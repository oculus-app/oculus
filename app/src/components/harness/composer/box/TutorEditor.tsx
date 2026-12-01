import type { ReactNode, RefObject } from "react";
import type { TutorAnswerFlow } from "@/components/harness/composer/useTutorAnswer";
import type { BoxKey, MentionInputHandle } from "@/components/harness/mentions/types";
import { ComposerEditor } from "@/components/harness/composer/editor/ComposerEditor";
import { AnswerEditor } from "./AnswerEditor";
import { BoxBar, ExpandButton, FormatMenus } from "./BoxBar";
import { BAR_HEIGHT } from "./boxShape";
import type { useTutorBox } from "./useTutorBox";

/**
 * The editor in the composer's frame. Off the Chat page it is the mention box
 * alone. On it, in every mode, the box takes its height (up to half the pane)
 * and the expand button in its top-right corner; a tutoring chat adds the
 * Text / Code row that button ends, and is a written answer's boxes or a code
 * box where `boxShape` says so. Chat mode has no row: its text keeps clear of
 * the button instead.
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
  onKeyDown: (e: BoxKey) => void;
  onFiles: (files: File[]) => void;
  onRefused: () => void;
  /** The mention box, given the cap it takes under the row. */
  children: (tall: { max: number; fill: boolean; min?: number } | undefined) => ReactNode;
}) {
  const { limit, expanded } = box;
  /** What the editor under the row may take. */
  const under = limit == null ? undefined : box.rich ? limit - BAR_HEIGHT : limit;
  const expand = <ExpandButton expanded={expanded} onToggle={box.toggle} />;
  const parts = tutor?.question.parts ?? [];
  return (
    <div
      ref={box.attach}
      className="relative flex min-w-0 flex-col gap-1"
      style={
        box.sized && limit != null
          ? { maxHeight: limit, height: expanded ? limit : undefined, minHeight: box.hold ?? undefined }
          : undefined
      }
    >
      {/* One corner in every mode: where a tutoring chat's row ends. A written
          answer's is in its first box's row. */}
      {box.sized && !box.writing && (
        <ExpandButton expanded={expanded} onToggle={box.toggle} className="absolute top-0 right-0 z-10" />
      )}
      {/* The Ask box's row is empty, so the box keeps its height. */}
      {box.rich && !box.writing && (
        <BoxBar>
          {box.bar && (
            <FormatMenus tag={box.code ? box.code.language : null} onFormat={box.setFormat} onTag={box.setTag} onDone={box.focus} />
          )}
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
          <ComposerEditor
            plain
            ref={inputRef}
            draft={draft}
            onEdit={(next) => onDraft(next)}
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
        // Chat mode's text keeps clear of the button. Wrapped in every mode, so
        // a mode change never remounts the editor.
        <div className={box.sized && !box.rich ? "pr-7" : undefined}>
          {/* The region's `minHeight` holds the Ask tab at the Answer tab's
              height; the field takes it too, so a click below the first line types. */}
          {children(
            box.sized && under != null
              ? { max: under, fill: expanded, min: box.hold == null ? undefined : Math.min(under, box.hold - BAR_HEIGHT) }
              : undefined,
          )}
        </div>
      )}
    </div>
  );
}
