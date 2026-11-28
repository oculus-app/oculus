import { useImperativeHandle, useRef, type KeyboardEvent, type ReactNode, type Ref } from "react";
import type { MentionInputHandle } from "@/components/harness/mentions/types";
import { BoxBar, FormatControls } from "./BoxBar";
import { PlainEditor } from "./PlainEditor";

/**
 * A written answer's boxes: one, or one under each part's heading, each text
 * or code by its own menu. Its handle writes into the box last focused.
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
  onRefused,
}: {
  ref?: Ref<MentionInputHandle>;
  /** Empty for a question with no parts. */
  parts: readonly string[];
  drafts: readonly string[];
  onDraft: (part: number, draft: string) => void;
  placeholder: string;
  language: string;
  onLanguage: (language: string) => void;
  /** The expand button, at the end of the first box's row. */
  expand: ReactNode;
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  onFiles: (files: File[]) => void;
  onRefused: () => void;
}) {
  const boxes = useRef<(MentionInputHandle | null)[]>([]);
  const focused = useRef(0);
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  useImperativeHandle(ref, (): MentionInputHandle => {
    const box = () => boxes.current[focused.current] ?? boxes.current[0];
    return {
      insertMention: (start, path) => box()?.insertMention(start, path),
      insertSkill: (start, name) => box()?.insertSkill(start, name),
      removeSkill: (name) => box()?.removeSkill(name),
      insertAttachments: (paths) => box()?.insertAttachments(paths),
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
        <div
          key={part || i}
          ref={(row) => {
            rows.current[i] = row;
          }}
          className="flex flex-[1_0_auto] flex-col gap-1"
        >
          <BoxBar>
            {part && <span className="mr-1 shrink-0 text-[11px] font-semibold text-foreground">Part ({part})</span>}
            <FormatControls
              draft={drafts[i] ?? ""}
              onDraft={(draft) => onDraft(i, draft)}
              language={language}
              onLanguage={onLanguage}
              onDone={() => rows.current[i]?.querySelector("textarea")?.focus()}
            />
            {i === 0 && expand}
          </BoxBar>
          <PlainEditor
            ref={(handle) => {
              boxes.current[i] = handle;
            }}
            draft={drafts[i] ?? ""}
            onDraft={(draft) => onDraft(i, draft)}
            label={part ? `Part (${part})` : "Your answer"}
            placeholder={i === 0 ? placeholder : `Your answer to part (${part})`}
            language={language}
            autoFocus={false}
            onKeyDown={onKeyDown}
            onFocus={() => {
              focused.current = i;
            }}
            onFiles={onFiles}
            onRefused={onRefused}
          />
        </div>
      ))}
    </>
  );
}
