import { useImperativeHandle, useRef, type ReactNode, type Ref } from "react";
import type { BoxKey, MentionInputHandle } from "@/components/harness/mentions/types";
import { ComposerEditor } from "@/components/harness/composer/editor/ComposerEditor";
import { cn } from "@/lib/utils";
import { BoxBar } from "./BoxBar";

/**
 * A written answer's boxes: one, or one under each part's heading, each the
 * composer's editor, code blocks and all (a code question's box opens on an
 * empty block in its language, `useTutorAnswer`). Its handle writes into the
 * box last focused.
 */
export function AnswerEditor({
  ref,
  parts,
  drafts,
  onDraft,
  placeholder,
  language,
  onLanguage,
  expand,
  onKeyDown,
  onFiles,
}: {
  ref?: Ref<MentionInputHandle>;
  /** Empty for a question with no parts. */
  parts: readonly string[];
  drafts: readonly string[];
  onDraft: (part: number, draft: string) => void;
  placeholder: string;
  /** The question's language, or the one last picked; empty for none. */
  language: string;
  onLanguage: (language: string) => void;
  /** The expand button, at the end of the first part's row. */
  expand: ReactNode;
  onKeyDown: (e: BoxKey) => void;
  onFiles: (files: File[]) => void;
}) {
  const boxes = useRef<(MentionInputHandle | null)[]>([]);
  const focused = useRef(0);
  useImperativeHandle(ref, (): MentionInputHandle => {
    const box = () => boxes.current[focused.current] ?? boxes.current[0];
    return {
      insertMention: (start, path) => box()?.insertMention(start, path),
      insertSkill: (start, name) => box()?.insertSkill(start, name),
      removeSkill: (name) => box()?.removeSkill(name),
      insertAttachments: (paths) => box()?.insertAttachments(paths),
      insertBlock: (kind, language, pickLanguage) => box()?.insertBlock(kind, language, pickLanguage),
      removeAttachment: (path) => boxes.current.forEach((b) => b?.removeAttachment(path)),
      removeToken: (start) => box()?.removeToken(start),
      pickedSkills: () => [],
      clear: () => boxes.current.forEach((b) => b?.clear()),
      replace: (text) => box()?.replace(text),
      prepend: (text) => box()?.prepend(text),
      append: (text) => box()?.append(text),
    };
  });

  return (
    <>
      {(parts.length ? parts : [""]).map((part, i) => (
        <div key={part || i} className="flex flex-[1_0_auto] flex-col gap-1">
          {part && (
            <BoxBar>
              <span className="mr-1 shrink-0 text-[11px] font-semibold text-foreground">Part ({part})</span>
              {i === 0 && expand}
            </BoxBar>
          )}
          <ComposerEditor
            ref={(handle) => {
              boxes.current[i] = handle;
            }}
            draft={drafts[i] ?? ""}
            onEdit={(draft) => onDraft(i, draft)}
            label={part ? `Part (${part})` : "Your answer"}
            placeholder={part ? `Answer part (${part})` : placeholder}
            language={language}
            onLanguage={onLanguage}
            onKeyDown={onKeyDown}
            onFocus={() => {
              focused.current = i;
            }}
            onFiles={onFiles}
            // A single box keeps clear of the corner's expand button.
            className={cn("flex-[1_0_auto]", !part && "pr-7")}
          />
        </div>
      ))}
    </>
  );
}
