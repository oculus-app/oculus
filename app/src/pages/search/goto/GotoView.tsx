import { useCallback, useMemo } from "react";
import { MagnifyingGlass } from "@phosphor-icons/react";
import { DidYouMean } from "@/components/ui/search/DidYouMean";
import { useNameSuggestion } from "@/hooks/find/useNameSuggestion";
import {
  GOTO_GROUPS,
  GOTO_PAGES,
  matchPages,
  meaningfulWords,
  pageTitle,
  pageVocabularyText,
  type PageMatch,
} from "@/lib/search/gotoPages";
import type { Suggestion } from "@/lib/search/suggest";
import { GroupTitle, NavRow } from "../NavRow";
import { EmptyBlock } from "../types/Parts";
import { useOpenItem } from "../useOpenItem";

/** The sentence under a page's name: what it is for, then which of the typed
 *  words found it. */
function PageSub({ match }: { match: PageMatch }) {
  return (
    <>
      {match.page.description}
      {match.matched.length > 0 && (
        <>
          {" · matched "}
          {match.matched.map((w, i) => (
            <span key={w}>
              {i > 0 && ", "}
              <em className="font-semibold not-italic text-tag-indigo-text">{w}</em>
            </span>
          ))}
        </>
      )}
    </>
  );
}

/**
 * The Search tab's Go to mode: every page of the app, found by its name or
 * by what it does (`matchPages`; the word lists are hand-kept, no model is
 * called). An empty field lists them all by group; text lists the best match,
 * then the others. ↵ goes there in this pane, ⌘↵ in a tab. A query nothing
 * matches offers "Did you mean" and a button that hands the words to the
 * Search start (`onSearchEverything`).
 */
export function GotoView({
  query,
  onUse,
  onSuggestion,
  onSearchEverything,
}: {
  query: string;
  onUse: (query: string) => void;
  onSuggestion: (s: Suggestion | null) => void;
  onSearchEverything: (query: string) => void;
}) {
  const { path } = useOpenItem();
  const matches = useMemo(() => matchPages(query), [query]);
  const names = useMemo(() => GOTO_PAGES.map(pageVocabularyText), []);
  const hasResultsFor = useCallback((q: string) => meaningfulWords(q).length > 0 && matchPages(q).length > 0, []);
  const typed = query.trim() !== "";
  const suggestion = useNameSuggestion(typed && matches.length === 0 ? query.trim() : "", names, hasResultsFor, onSuggestion);

  if (matches.length === 0) {
    return (
      <>
        {suggestion && (
          <div className="mt-2">
            <DidYouMean suggestion={suggestion} onUse={onUse} hint="tab" />
          </div>
        )}
        <EmptyBlock
          title={`No page of the app matches “${query.trim()}”.`}
          hint="Search your library for it instead."
          action={{
            label: "Search everything",
            icon: <MagnifyingGlass size={13} />,
            run: () => onSearchEverything(query.trim()),
          }}
        />
      </>
    );
  }

  let index = 0;
  const row = (m: PageMatch) => {
    const Glyph = m.page.icon;
    return (
      <NavRow
        key={m.page.path}
        index={index++}
        href={m.page.path}
        lead={<Glyph size={16} />}
        title={pageTitle(m.page)}
        sub={<PageSub match={m} />}
        oneLine
        onOpen={(newTab) => path(m.page.path, newTab)}
      />
    );
  };

  const hasWords = meaningfulWords(query).length > 0;
  if (!hasWords) {
    return (
      <>
        {GOTO_GROUPS.map((group) => {
          const inGroup = matches.filter((m) => m.page.group === group);
          return (
            <section key={group} aria-labelledby={`search-goto-${group}`}>
              <GroupTitle id={`search-goto-${group}`} count={inGroup.length}>
                {group}
              </GroupTitle>
              {inGroup.map(row)}
            </section>
          );
        })}
      </>
    );
  }

  const [best, ...rest] = matches;
  return (
    <>
      <section aria-labelledby="search-goto-best">
        <GroupTitle id="search-goto-best">Best match</GroupTitle>
        {row(best)}
      </section>
      {rest.length > 0 && (
        <section aria-labelledby="search-goto-also">
          <GroupTitle id="search-goto-also" count={rest.length}>
            Also
          </GroupTitle>
          {rest.map(row)}
        </section>
      )}
    </>
  );
}
