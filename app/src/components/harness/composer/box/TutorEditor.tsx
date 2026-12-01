import type { ReactNode, RefObject } from "react";
import type { TutorAnswerFlow } from "@/components/harness/composer/useTutorAnswer";
import type { BoxKey, MentionInputHandle } from "@/components/harness/mentions/types";
import { AnswerEditor } from "./AnswerEditor";
import { ExpandButton } from "./BoxBar";
import type { useTutorBox } from "./useTutorBox";

/**
 * The editor in the composer's frame. Off the Chat page it is the mention box
 * alone. On it, in every mode, the box takes its height (up to half the pane)
 * and the expand button in its top-right corner, which its text keeps clear
 * of; while a written question has the box, its answer's boxes stand in for
 * the mention box.
 */
export function TutorEditor({
  box,
  tutor,
  answerRef,
  placeholder,
  onKeyDown,
  onFiles,
  children,
}: {
  box: ReturnType<typeof useTutorBox>;
  tutor: TutorAnswerFlow | null;
  /** A written answer's. */
  answerRef: RefObject<MentionInputHandle | null>;
  placeholder: string;
  onKeyDown: (e: BoxKey) => void;
  onFiles: (files: File[]) => void;
  /** The mention box, given the cap it takes. */
  children: (tall: { max: number; fill: boolean; min?: number } | undefined) => ReactNode;
}) {
  const { limit, expanded } = box;
  const parts = tutor?.question.parts ?? [];
  const expand = <ExpandButton expanded={expanded} onToggle={box.toggle} />;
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
      {/* One corner in every mode. A multi-part answer's is in its first
          part's row. */}
      {box.sized && !(box.writing && parts.length) && (
        <ExpandButton expanded={expanded} onToggle={box.toggle} className="absolute top-0 right-0 z-10" />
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
          />
        </div>
      ) : (
        // The text keeps clear of the corner button. Wrapped in every mode,
        // so a mode change never remounts the editor.
        <div className={box.sized ? "pr-7" : undefined}>
          {/* The region's `minHeight` holds the Ask tab at the Answer tab's
              height; the field takes it too, so a click below the first line types. */}
          {children(
            box.sized && limit != null
              ? { max: limit, fill: expanded, min: box.hold == null ? undefined : Math.min(limit, box.hold) }
              : undefined,
          )}
        </div>
      )}
    </div>
  );
}
