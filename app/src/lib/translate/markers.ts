/** The model wraps each term it kept in the learning language in `[[ ]]`
 *  (`translate/prompt.rs`). The window shows them as inline code and Copy
 *  drops the brackets. */

const TERM = /\[\[([^\s\[\]`][^\[\]\n`]*)\]\]/g;

export function markKeyTerms(text: string): string {
  return text.replace(TERM, (_all, term: string) => `\`${term}\``);
}

export function plainKeyTerms(text: string): string {
  return text.replace(TERM, (_all, term: string) => term);
}
