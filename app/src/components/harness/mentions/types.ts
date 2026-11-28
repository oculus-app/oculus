export type CaretSpot = { chunk: number; offset: number };

export type Landing = {
  chunk: number;
  offset: number;
  /** Present when preserving a non-collapsed range selection across a redraw. */
  anchor?: CaretSpot;
  focus: boolean;
};

/** The structural edits. Typing, caret, selection and undo stay the browser's;
 *  content comes back through `onEdit`. */
export interface MentionInputHandle {
  /** Swap the `@…` token starting at message offset `start` for a chip plus a space. */
  insertMention(start: number, path: string): void;
  /** Swap the `/…` token starting at `start` for a skill chip plus a space. */
  insertSkill(start: number | null, name: string): void;
  /** Every chip of this skill taken out of the box. */
  removeSkill(name: string): void;
  /** Attachment chips (each a `./attachments/…` path) at the caret, or at the
   *  end when the box has no caret; the caret lands after them. */
  insertAttachments(paths: string[]): void;
  /** Every chip of this attachment taken out of the box. */
  removeAttachment(path: string): void;
  /** Drop the token from `start` to the caret (a command that sends nothing). */
  removeToken(start: number): void;
  /** The names of the skill chips in the box, in order. */
  pickedSkills(): string[];
  /** Empty the box. `focus` puts the caret in it even if focus was elsewhere
   *  (the Send button); left out, focus stays where it was. */
  clear(focus?: boolean): void;
  /** Everything typed swapped for `text`, its chips drawn, the caret at the end. */
  replace(text: string): void;
  /** Put handed-back text in front of what is typed, mentions restored to chips. */
  prepend(text: string): void;
  /** Put text after what is typed, a blank line between, as plain text. */
  append(text: string): void;
}
