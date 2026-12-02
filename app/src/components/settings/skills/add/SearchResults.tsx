import { useEffect, useState, type KeyboardEvent } from "react";
import { ArrowSquareOut } from "@phosphor-icons/react";

import { SKILLS_SH, installCount, type SkillSearchResult } from "@/lib/harness/skillSearch";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import type { SkillSearch } from "./useSkillSearch";

export const SEARCH_LIST_ID = "add-skill-search-results";
const optionId = (i: number) => `${SEARCH_LIST_ID}-${i}`;

/** The results the cursor moves over: what is on screen, old or new. */
function shown(search: SkillSearch): SkillSearchResult[] {
  if (search.kind === "done") return search.results;
  if (search.kind === "loading") return search.results ?? [];
  return [];
}

/**
 * The field's keyboard over the results: ↓ and ↑ move a highlight, Enter
 * picks it. `onKeyDown` returns true when it used the key, so the field's own
 * Enter (Continue) only runs otherwise.
 */
export function useResultCursor(search: SkillSearch, onPick: (url: string) => void) {
  const results = shown(search);
  const [active, setActive] = useState(-1);
  const key = search.kind === "idle" ? "" : search.query;
  useEffect(() => setActive(-1), [key]);

  const onKeyDown = (e: KeyboardEvent): boolean => {
    if (results.length === 0) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i < 0 ? (step > 0 ? 0 : results.length - 1) : (i + step + results.length) % results.length));
      return true;
    }
    if (e.key === "Enter" && active >= 0 && results[active]) {
      e.preventDefault();
      onPick(results[active].url);
      return true;
    }
    return false;
  };

  return {
    active,
    setActive,
    onKeyDown,
    /** For the field: what it controls and which option is highlighted. */
    fieldProps: {
      role: "combobox",
      "aria-expanded": results.length > 0,
      "aria-controls": SEARCH_LIST_ID,
      "aria-activedescendant": active >= 0 ? optionId(active) : undefined,
    } as const,
  };
}

/**
 * skills.sh's answer under the link field: rows of name, repository and
 * install count, a plain "No skills match", or "Search is unavailable" with
 * a way to the site. A picked row's link is fetched as if it were pasted.
 */
export function SearchResults({
  search,
  active,
  onActive,
  onPick,
}: {
  search: SkillSearch;
  active: number;
  onActive: (i: number) => void;
  onPick: (url: string) => void;
}) {
  if (search.kind === "failed") {
    return (
      <div role="status" className="flex flex-wrap items-center justify-between gap-2 py-1 text-xs text-muted-foreground">
        <span>Search is unavailable. A link still works.</span>
        {/* The shell opens a web link in the in-app browser (`openLink`). */}
        <Button asChild variant="outline" size="xs">
          <a href={SKILLS_SH}>
            Open skills.sh
            <ArrowSquareOut />
          </a>
        </Button>
      </div>
    );
  }
  const results = shown(search);
  if (search.kind === "done" && results.length === 0) {
    return <p className="py-1 text-xs text-muted-foreground">No skills match “{search.query}”.</p>;
  }
  if (results.length === 0) return null;
  return (
    <ul
      id={SEARCH_LIST_ID}
      role="listbox"
      aria-label="Skills on skills.sh"
      className={cn(
        "-mx-1 max-h-64 divide-y divide-border-subtle overflow-y-auto rounded-lg border border-border-subtle transition-opacity will-change-[opacity]",
        search.kind === "loading" && "opacity-60",
      )}
    >
      {results.map((r, i) => (
        <li
          key={r.url}
          id={optionId(i)}
          role="option"
          aria-selected={i === active}
          onMouseEnter={() => onActive(i)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(r.url)}
          className={cn(
            "flex cursor-pointer items-baseline gap-2 px-3 py-2",
            i === active ? "bg-accent" : "hover:bg-accent/60",
          )}
        >
          <span className="min-w-0 truncate text-xs text-foreground">{r.name}</span>
          <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">{r.source}</span>
          {r.installs != null && (
            <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{installCount(r.installs)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
