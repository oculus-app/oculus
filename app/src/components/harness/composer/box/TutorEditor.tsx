import type { KeyboardEvent, ReactNode, RefObject } from "react";
import type { TutorAnswerFlow } from "@/components/harness/composer/useTutorAnswer";
import type { MentionInputHandle } from "@/components/harness/mentions/types";
import { AnswerEditor } from "./AnswerEditor";
import { BoxBar, ExpandButton, FormatControls } from "./BoxBar";
import { BAR_HEIGHT } from "./boxShape";
import { PlainEditor } from "./PlainEditor";
import type { useTutorBox } from "./useTutorBox";

/**
 * The editor in the composer's frame. Outside a tutoring chat it is the
 * mention box alone. In one it takes its Text / Code row and its height, and
 * is a written answer's boxes or a code box where `boxShape` says so.
 */
export function TutorEditor({
  box,
  tutor,
  inputRef,
  answerRef,
  draft,
  onDraft,
  placeholder,
  autoFocus,
  onKeyDown,
  onFiles,
  onRefused,
  children,
}: {
  box: ReturnType<typeof useTutorBox>;
  tutor: TutorAnswerFlow | null;
  /** The plain box's handle, a code box's too. */
  inputRef: RefObject<MentionInputHandle | null>;
  /** A written answer's. */
  answerRef: RefObject<MentionInputHandle | null>;
  draft: string;
  onDraft: (draft: string) => void;
  placeholder: string;
  autoFocus?: boolean;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
  onFiles: (files: File[]) => void;
  onRefused: () => void;
  /** The mention box, given the cap it takes under the row. */
  children: (tall: { max: number; fill: boolean; min?: number } | undefined) => ReactNode;
}) {
  const { limit, expanded } = box;
  const under = limit == null ? undefined : limit - BAR_HEIGHT;
  const expand = <ExpandButton expanded={expanded} onToggle={box.toggle} />;
  const parts = tutor?.question.parts ?? [];
  return (
    <div
      ref={box.attach}
      className="flex min-w-0 flex-col gap-1"
      style={
        box.rich && limit != null
          ? { maxHeight: limit, height: expanded ? limit : undefined, minHeight: box.hold ?? undefined }
          : undefined
      }
    >
      {/* A written answer's rows are its boxes'; the Ask box has no menu. */}
      {box.rich && !box.writing && (
        <BoxBar>
          {box.bar && (
            <FormatControls draft={draft} onDraft={onDraft} language={box.language} onLanguage={box.setLanguage} onDone={box.focus} />
          )}
          {expand}
        </BoxBar>
      )}
      {box.writing && tutor ? (
        <div className="flex min-h-0 flex-auto flex-col gap-2 overflow-y-auto">
          <AnswerEditor
            ref={answerRef}
            parts={parts}
            drafts={tutor.drafts}
            onDraft={tutor.setDraft}
            placeholder={placeholder}
            language={box.language}
            onLanguage={box.setLanguage}
            expand={expand}
            onKeyDown={onKeyDown}
            onFiles={onFiles}
            onRefused={onRefused}
          />
        </div>
      ) : box.code ? (
        <div className="flex min-h-0 flex-auto flex-col overflow-y-auto">
          <PlainEditor
            ref={inputRef}
            draft={draft}
            onDraft={onDraft}
            label="Message"
            placeholder={placeholder}
            language={box.language}
            autoFocus={autoFocus && !box.swapped}
            onKeyDown={onKeyDown}
            onFiles={onFiles}
            onRefused={onRefused}
          />
        </div>
      ) : (
        // The wrapper's `minHeight` holds the Ask tab at the Answer tab's height;
        // the field takes that room too, so a click below the first line types.
        children(
          box.rich && under != null
            ? { max: under, fill: expanded, min: box.hold == null ? undefined : Math.min(under, box.hold - BAR_HEIGHT) }
            : undefined,
        )
      )}
    </div>
  );
}
