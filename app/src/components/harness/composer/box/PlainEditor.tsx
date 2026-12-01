import { useImperativeHandle, useRef, type KeyboardEvent, type Ref } from "react";
import type { MentionInputHandle } from "@/components/harness/mentions/types";
import { appendAttachmentRefs, attachableFiles, isImagePath } from "@/lib/harness/attachments";
import {
  backtickSwitch,
  codeIndent,
  codeNewLine,
  joinDrafts,
  readCode,
  writeCode,
  type CodeEdit,
} from "@/lib/harness/codeDraft";
import { cn } from "@/lib/utils";

/** The mirror and the field share one grid cell and one type, so the field is
 *  as tall as its words with nothing measured. */
const TYPE = "col-start-1 row-start-1 min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere]";
const TEXT = "text-[13px] leading-[16px]";
const CODE = "font-mono text-[12px] leading-[18px] [tab-size:4]";

/**
 * A plain text field over one draft, as text or as code (`readCode`): a code
 * box, and each box of a written answer. It keeps pasted indentation, and in
 * code Return keeps the line's indent and Tab indents (Esc then Tab leaves).
 * Its handle is `MentionInput`'s, less the chips: a file other than a picture
 * is written into text as its path, and code takes none.
 */
export function PlainEditor({
  ref,
  draft,
  onDraft,
  label,
  placeholder,
  language,
  autoFocus,
  onKeyDown,
  onFocus,
  onFiles,
  onRefused,
}: {
  ref?: Ref<MentionInputHandle>;
  draft: string;
  onDraft: (draft: string) => void;
  /** The field's accessible name. */
  label: string;
  placeholder?: string;
  /** What a code box opened by backticks takes when none is typed. */
  language: string;
  autoFocus?: boolean;
  /** Runs first; a key it prevents is not the field's. */
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  onFocus?: () => void;
  onFiles?: (files: File[]) => void;
  /** A file was refused: a code box takes pictures only. */
  onRefused?: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  /** Esc was the last key, so Tab leaves the box. */
  const leaving = useRef(false);
  const code = readCode(draft);
  const value = code ? code.code : draft;
  // Two handle edits can land before the next render.
  const latest = useRef(draft);
  latest.current = draft;
  const set = (next: string) => {
    latest.current = next;
    onDraft(next);
  };

  useImperativeHandle(ref, (): MentionInputHandle => ({
    insertMention() {},
    insertSkill() {},
    removeSkill() {},
    removeToken() {},
    pickedSkills: () => [],
    insertAttachments(paths) {
      const files = paths.filter((p) => !isImagePath(p));
      if (!files.length) return;
      if (readCode(latest.current)) onRefused?.();
      else set(appendAttachmentRefs(latest.current, files));
    },
    removeAttachment(path) {
      set(latest.current.split(`\`${path}\``).join(""));
    },
    clear: () => set(""),
    replace(text) {
      set(text);
      field.current?.focus();
    },
    prepend: (text) => set(joinDrafts(text, latest.current)),
    append(text) {
      const now = readCode(latest.current);
      if (now) set(writeCode(now.language, now.code ? `${now.code}\n${text}` : text));
      else set(latest.current.trim() ? `${latest.current.trimEnd()}\n\n${text}` : text);
    },
  }));

  /** Through the browser's own insert, so ⌘Z takes it back. */
  function apply(el: HTMLTextAreaElement, edit: CodeEdit) {
    el.setSelectionRange(edit.start, edit.end);
    const typed = edit.insert
      ? document.execCommand?.("insertText", false, edit.insert)
      : document.execCommand?.("delete");
    if (!typed) {
      el.value = el.value.slice(0, edit.start) + edit.insert + el.value.slice(edit.end);
      set(writeCode(readCode(latest.current)?.language ?? "", el.value));
    }
    el.setSelectionRange(...edit.select);
  }

  function keyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    const bare = !e.metaKey && !e.ctrlKey && !e.altKey;
    if (!code && e.key === "Enter" && bare && !e.shiftKey) {
      const next = backtickSwitch(draft, language);
      if (next) {
        e.preventDefault();
        return set(next);
      }
    }
    onKeyDown?.(e);
    const left = leaving.current;
    if (e.key !== "Shift") leaving.current = e.key === "Escape";
    if (e.defaultPrevented || !code || !bare) return;
    const el = e.currentTarget;
    if (e.key === "Enter") {
      e.preventDefault();
      apply(el, codeNewLine(el.value, el.selectionStart, el.selectionEnd));
    } else if (e.key === "Tab" && !left) {
      e.preventDefault();
      apply(el, codeIndent(el.value, el.selectionStart, el.selectionEnd, e.shiftKey));
    }
  }

  const type = cn(TYPE, code ? CODE : TEXT);
  return (
    <div className={cn("grid min-w-0 flex-[1_0_auto] grid-cols-[minmax(0,1fr)]", code && "rounded-lg border border-border-subtle bg-surface px-2.5 py-2")}>
      <div aria-hidden className={cn(type, "invisible")}>
        {/* The last line has height even when empty. */}
        {`${value || placeholder || ""}​`}
      </div>
      <textarea
        ref={field}
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        rows={1}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        spellCheck={!code}
        autoCorrect={code ? "off" : undefined}
        autoCapitalize={code ? "off" : undefined}
        onChange={(e) => set(code ? writeCode(code.language, e.target.value) : e.target.value)}
        onKeyDown={keyDown}
        onFocus={onFocus}
        onPaste={(e) => {
          const files = onFiles ? attachableFiles(e.clipboardData.files) : [];
          if (!files.length) return;
          e.preventDefault();
          onFiles?.(files);
        }}
        className={cn(type, "h-full w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-foreground outline-none select-text placeholder:text-muted-foreground")}
      />
    </div>
  );
}
