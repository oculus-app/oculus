import { useCallback, useEffect, useMemo, useState } from "react";
import { CaretRight } from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";
import { DidYouMean } from "@/components/ui/search/DidYouMean";
import { Fold } from "@/components/ui/Fold";
import { useNameSuggestion } from "@/hooks/find/useNameSuggestion";
import { useSubjects } from "@/hooks/data/useSubjects";
import type { Suggestion } from "@/lib/search/suggest";
import { earlierSummary, foldOpensFor, matchSubjects, splitSubjects, subjectText } from "@/lib/search/subjectGrid";
import { newCountForSubject, useNewFilesStore } from "@/stores/sync/newFilesStore";
import { GroupTitle } from "../NavRow";
import { EmptyBlock, SkeletonRows } from "../types/Parts";
import { useOpenItem } from "../useOpenItem";
import { SubjectTile } from "./SubjectTile";

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2";
const SYNC_HREF = "/sync";

/**
 * The Search tab's Subjects mode: this term's subjects as a grid that follows
 * the pane's width, earlier terms folded under it, the field filtering by code
 * or name. A match among the earlier terms opens the fold. ↵ opens the
 * subject's Overview in this pane, ⌘↵ in a tab; the arrows are
 * `gridMove` (`SearchPage`).
 */
export function SubjectsView({
  query,
  onUse,
  onSuggestion,
}: {
  query: string;
  onUse: (query: string) => void;
  onSuggestion: (s: Suggestion | null) => void;
}) {
  const navigate = useNavigate();
  const { path } = useOpenItem();
  const { subjects, loading } = useSubjects();
  const counts = useNewFilesStore((s) => s.bySubject);
  const matched = useMemo(() => matchSubjects(subjects, query), [subjects, query]);
  const split = useMemo(() => splitSubjects(matched), [matched]);
  const names = useMemo(() => subjects.map(subjectText), [subjects]);
  const hasResultsFor = useCallback((q: string) => matchSubjects(subjects, q).length > 0, [subjects]);
  const noMatch = subjects.length > 0 && matched.length === 0;
  const suggestion = useNameSuggestion(noMatch ? query.trim() : "", names, hasResultsFor, onSuggestion);

  // The reader's own choice wins until the text changes; then a match opens it.
  const [chosen, setChosen] = useState<boolean | null>(null);
  useEffect(() => setChosen(null), [query]);
  const folded = chosen ?? foldOpensFor(query, split);

  if (subjects.length === 0) {
    if (loading) return <SkeletonRows label="Reading subjects" rows={3} />;
    return (
      <EmptyBlock
        title="No subjects yet."
        hint="Sync adds your subjects from Canvas."
        action={{ label: "Open Sync", run: () => navigate(SYNC_HREF) }}
      />
    );
  }
  if (noMatch) {
    return (
      <>
        {suggestion && (
          <div className="mt-2">
            <DidYouMean suggestion={suggestion} onUse={onUse} hint="tab" />
          </div>
        )}
        <EmptyBlock
          title={`No subject matches “${query.trim()}”.`}
          hint="Try a code such as MAST or part of a name."
          action={{ label: "Clear filter", run: () => onUse("") }}
        />
      </>
    );
  }

  let index = 0;
  const tile = (s: (typeof matched)[number]) => {
    const href = `/subjects/${s.id}`;
    return (
      <SubjectTile
        key={s.id}
        index={index++}
        subject={s}
        fresh={newCountForSubject(counts, s.id)}
        href={href}
        onOpen={(newTab) => path(href, newTab)}
      />
    );
  };

  return (
    <>
      {split.thisTerm.length > 0 && (
        <section aria-labelledby="search-subjects-now">
          <GroupTitle id="search-subjects-now" count={split.thisTerm.length}>
            {split.thisTermName}
          </GroupTitle>
          <div className={GRID}>{split.thisTerm.map(tile)}</div>
        </section>
      )}
      {split.earlier.length > 0 && (
        <div className="mt-4 border-t border-border-subtle pt-1">
          <button
            type="button"
            aria-expanded={folded}
            onClick={() => setChosen(!folded)}
            className="flex h-9 w-full cursor-pointer items-center gap-1.5 rounded-lg px-1 text-left font-display text-[12.5px] font-semibold text-foreground outline-none hover:bg-accent focus-visible:outline-1 focus-visible:outline-brand"
          >
            <CaretRight size={11} className={folded ? "rotate-90 transition-transform" : "transition-transform"} />
            Earlier terms
            <span className="ml-auto font-sans text-[11px] font-normal tabular-nums text-ink-700">
              {earlierSummary(split.earlier)}
            </span>
          </button>
          <Fold open={folded}>
            {folded
              ? split.earlier.map((term, i) => (
                  <section key={term.name} aria-labelledby={`search-subjects-term-${i}`}>
                    <GroupTitle id={`search-subjects-term-${i}`} count={term.subjects.length}>
                      {term.name}
                    </GroupTitle>
                    <div className={GRID}>{term.subjects.map(tile)}</div>
                  </section>
                ))
              : null}
          </Fold>
        </div>
      )}
    </>
  );
}
