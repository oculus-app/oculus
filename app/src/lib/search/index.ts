/**
 * The one search behind the Search tab (`pages/search/`) and the subject nav; a new kind of thing to find is a change here only.
 *
 * Searches titles (subjects, files, lectures, projects, tasks) and parsed text
 * via `pages_fts` — not page-image embeddings, which cost a cloud round trip
 * per query (`docs/retrieval.md`). A URL is offered as a page; anything else
 * falls through to a web search.
 *
 * Builds data only: icons are named and a row's destination is a `target`, so
 * each surface supplies its own navigation via {@link openSearchItem}.
 *
 * A caller may narrow it with filters: `in:<subject>` and `type:<kind>`
 * ({@link SearchFilter}).
 */

export { runSearch } from "./run";
export { openSearchItem, type OpenSearchOptions } from "./open";
export type { IconSpec, SearchItem, SearchOptions, SearchSection } from "./types";
export type { KindId, SearchFilter } from "./filters";
