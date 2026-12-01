/** The structural edits. Typing, caret and selection stay the editor's;
 *  content comes back through `onEdit`. */
export interface MentionInputHandle {
  /** Swap the `@…` token starting at message offset `start` for a chip plus a space. */
  insertMention(start: number, path: string): void;
  /** Swap the `/…` token starting at `start` for a skill chip plus a space. */
  insertSkill(start: number | null, name: string): void;
  /** Every chip of this skill taken out of the box. */
  removeSkill(name: string): void;
  /** Attachment chips (each a `./attachments/…` path) at the caret, which
   *  the box keeps while focus is away; the caret lands after them. */
  insertAttachments(paths: string[]): void;
  /** An empty code block (`language` its fence tag, empty or left out for
   *  none) or `$$` block at the caret the box keeps, on lines of its own and
   *  after any code block or maths the caret is in or chip it is against, as
   *  one undo step; the caret lands inside it and the box takes focus.
   *  `pickLanguage` then opens the new code block's language picker. */
  insertBlock(kind: "code" | "maths", language?: string, pickLanguage?: boolean): void;
  /** Every chip of this attachment taken out of the box. */
  removeAttachment(path: string): void;
  /** Drop the token from `start` to the caret (a command that sends nothing). */
  removeToken(start: number): void;
  /** The names of the skill chips in the box, in order. */
  pickedSkills(): string[];
  /** Empty the box, and its undo history with it. `focus` puts the caret in
   *  it even if focus was elsewhere (the Send button); left out, focus stays
   *  where it was. */
  clear(focus?: boolean): void;
  /** Everything typed swapped for `text`, its chips drawn, the caret at the end. */
  replace(text: string): void;
  /** Put handed-back text in front of what is typed, mentions restored to chips. */
  prepend(text: string): void;
  /** Put text after what is typed, a blank line between, as plain text. */
  append(text: string): void;
}

/** A key in a composer's editor as its `onKeyDown` gets it: what the
 *  composer's hooks read of a keydown. `preventDefault` claims it, so the
 *  editor does nothing more with it. */
export interface BoxKey {
  key: string;
  /** The caret is in a code block, or between a `$$` block's delimiter
   *  lines, where ⌘↩ is the send. */
  inCode: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  repeat: boolean;
  nativeEvent: KeyboardEvent;
  readonly defaultPrevented: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

/** Where the composer's menu hangs off message offset `offset`: that
 *  character's left edge and its line's top and bottom, in viewport pixels,
 *  or null when it cannot be measured. */
export type AnchorAt = (offset: number) => { left: number; top: number; bottom: number } | null;
