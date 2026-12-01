/**
 * The inside of a `~~~tutor-*` block: a `key: value` header and a body.
 * `tutorCards.ts` reads the question blocks with it and `tutorSession.ts` the
 * session's. docs/harness.md, "Tutor questions are cards".
 */

const FIELD = /^([A-Za-z][\w-]*)[ \t]*:(.*)$/;

/** A block's `key: value` header and its body. The header ends at a `---`
 *  line, or without one at the first line that is not a field. */
export function readBlock(source: string): { fields: Record<string, string>; body: string } {
  const lines = source.split("\n");
  const rule = lines.findIndex((line) => /^---[ \t]*$/.test(line));
  const fields: Record<string, string> = {};
  let at = 0;
  for (; at < (rule < 0 ? lines.length : rule); at++) {
    const field = FIELD.exec(lines[at].trim());
    if (field) fields[field[1].toLowerCase()] = field[2].trim();
    else if (rule < 0 && lines[at].trim()) break;
  }
  const body = lines.slice(rule < 0 ? at : rule + 1).join("\n").replace(/^\n+/, "").trimEnd();
  return { fields, body };
}

/** A question id as every lookup compares it: the tutor may write `Q1` in a
 *  question and `q1` in its result, and the student type either. */
export const sameId = (id: string) => id.toLowerCase();

/** `value` as the one of `all` it names, whatever its case. */
export const oneOf = <T extends string>(all: readonly T[], value: string | undefined): T | undefined =>
  all.find((v) => v === value?.toLowerCase());
