import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MagnifyingGlass, X } from "@phosphor-icons/react";
import { useLocation, useNavigate } from "react-router-dom";
import { PaneBreadcrumb, PaneHeaderRow } from "@/components/tabs/PaneHeader";
import { usePaneTab, useTabActive, useTabId } from "@/components/tabs/TabContext";
import type { BreadcrumbItem } from "@/components/ui/Breadcrumb";
import { KeyCap } from "@/components/ui/KeyCap";
import { DidYouMean } from "@/components/ui/search/DidYouMean";
import { useDidYouMean } from "@/hooks/find/useDidYouMean";
import { useLibraryVocabulary } from "@/hooks/find/useLibraryVocabulary";
import { useSearchFor } from "@/hooks/find/useSearch";
import { useSubjects } from "@/hooks/data/useSubjects";
import { runSearch, type SearchItem } from "@/lib/search";
import type { Suggestion } from "@/lib/search/suggest";
import {
  escapeStep,
  moveFocus,
  SEARCH_HREF,
  SEARCH_MODES,
  searchModeHref,
  searchModeOf,
  searchUpHref,
} from "@/lib/search/searchTab";
import { gridMove, type GridKey } from "@/lib/search/subjectGrid";
import { searchTypeOf, typeCrumb, typeOf, typePlaceholder } from "@/lib/search/typeList";
import { shortcut } from "@/lib/platform";
import { useSearchFocus } from "@/stores/shell/searchTabStore";
import { usePaneBack, useTabStore } from "@/stores/shell/tabStore";
import { NavStop } from "./NavRow";
import { ContentView } from "./content/ContentView";
import { GotoView } from "./goto/GotoView";
import { ResultsView } from "./ResultsView";
import { SearchFooter, type Hint } from "./SearchFooter";
import { StartView } from "./StartView";
import { MODE_INFO } from "./modes";
import { TypePage } from "./types/TypePage";
import { SubjectsView } from "./subjects/SubjectsView";
import { TypesView } from "./types/TypesView";
import { useOpenItem } from "./useOpenItem";

const START_PLACEHOLDER = "Search subjects, files, pages and course content…";

/**
 * The page the rail's glass icon and ⌘K open (`openSearchTab`). One field over the
 * four modes and Recent; typing swaps those for the search results
 * (`app/src/lib/search/`). A mode is a route (`/search/<mode>`, and a type
 * `/search/types/<type>`), so Back and the breadcrumb work; Esc closes the side panel, then clears the text, then
 * goes up a level. Focus really moves from the field into the rows and back.
 * Every breakpoint is a container query on the pane (`@container/pane`).
 */
export default function SearchPage() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const mode = searchModeOf(pathname);
  const typeId = searchTypeOf(pathname);
  const type = typeId ? typeOf(typeId) : null;
  const paneId = useTabId();
  const { tabId, side } = usePaneTab();
  const active = useTabActive();
  const focusSeq = useSearchFocus((s) => s.seq);
  const { item: openItem } = useOpenItem();
  const hideSide = useTabStore((s) => s.hideSide);
  const sideOpen = useTabStore((s) => {
    const panel = s.tabs.find((t) => t.id === tabId)?.side;
    return side === "main" && !!panel && !panel.hidden;
  });
  const { backPath } = usePaneBack(paneId);
  const { subjects, current, loading: subjectsLoading } = useSubjects();

  const [query, setQuery] = useState("");
  const [stop, setStop] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // The words Go to hands to the start, which would otherwise clear them.
  const handOff = useRef<string | null>(null);
  const typing = mode === null && query.trim() !== "";

  const found = useSearchFor(typing ? query : "", { subjects, current });
  // The start page stays until the first results for typed text arrive, and
  // earlier results stay until the next set does: the empty query's list never shows.
  const showResults = typing && found.query.trim() !== "";
  const sections = found.sections;
  const vocabulary = useLibraryVocabulary(typing && query.trim().length >= 4);
  // The web row is always there, so only the library's own results count.
  const hasResultsFor = useCallback(
    async (corrected: string) =>
      (await runSearch(corrected, { subjects, current, noWeb: true })).length > 0,
    [subjects, current],
  );
  const startSuggestion = useDidYouMean(typing ? query : "", vocabulary?.course, hasResultsFor);
  // A mode's page reports its own correction, so Tab in the field takes it.
  const [modeSuggestion, setModeSuggestion] = useState<Suggestion | null>(null);
  const suggestion = mode === null ? startSuggestion : modeSuggestion;

  // Arriving, by a new tab, the tab strip or the glass icon again: the field
  // is focused with its text selected. A new level starts empty.
  useEffect(() => {
    if (!active || side !== "main") return;
    input.current?.focus();
    input.current?.select();
  }, [active, side, focusSeq]);
  useEffect(() => {
    setQuery(handOff.current ?? "");
    handOff.current = null;
    setStop(0);
    input.current?.focus();
  }, [mode, typeId]);
  useEffect(() => setStop(0), [query]);

  const rows = () => [...(root.current?.querySelectorAll<HTMLElement>("[data-nav]") ?? [])];

  const pick = (item: SearchItem, newTab: boolean) => openItem(item, newTab);

  // The correction replaces the text and the caret returns to the field.
  function takeSuggestion(corrected: string) {
    setQuery(corrected);
    input.current?.focus();
  }

  function searchEverything(text: string) {
    handOff.current = text;
    navigate(SEARCH_HREF);
  }

  function goUp() {
    // One level only: Back when that is where the pane came from.
    const up = searchUpHref(pathname) ?? SEARCH_HREF;
    if (backPath && backPath.split("?")[0] === up) navigate(-1);
    else navigate(up);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.nativeEvent.isComposing) return;
    // A popover is portalled out of the page, but its keys still bubble
    // through React; Esc there closes the popover alone.
    if (!root.current?.contains(e.target as Node)) return;
    if (e.key === "Escape") {
      const step = escapeStep({ sideOpen, query, mode });
      if (step === "none") return;
      e.preventDefault();
      e.stopPropagation();
      if (step === "close-side") hideSide(tabId);
      else if (step === "clear") {
        setQuery("");
        input.current?.focus();
      } else goUp();
      return;
    }
    const target = e.target as HTMLElement;
    const inField = target === input.current;
    const onRow = target.hasAttribute("data-nav");
    const listed =
      showResults || ((mode === "types" || mode === "content" || mode === "subjects" || mode === "goto") && query.trim() !== "");
    if (e.key === "Enter" && inField && listed && !(e.metaKey || e.ctrlKey)) {
      // A fast typist's Enter opens the first row.
      const first = rows()[0];
      if (first) {
        e.preventDefault();
        first.click();
      }
      return;
    }
    if (e.key === "Tab" && inField && suggestion && !e.shiftKey) {
      e.preventDefault();
      takeSuggestion(suggestion.query);
      return;
    }
    if (mode === "subjects" && (inField || onRow) && e.key.startsWith("Arrow")) {
      // The tiles are a grid: the arrows follow where they are drawn. In the
      // field only ↓ leaves it; ← → ↑ keep the caret's own moves.
      if (inField && e.key !== "ArrowDown") return;
      const list = rows();
      const to = gridMove(
        list.map((el) => el.getBoundingClientRect()),
        onRow ? list.indexOf(target) : -1,
        e.key as GridKey,
      );
      e.preventDefault();
      if (to === "field") input.current?.focus();
      else if (to !== null) list[to]?.focus();
      return;
    }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && (inField || onRow)) {
      // ↑ in the field keeps the caret's own move to the start.
      if (inField && e.key === "ArrowUp") return;
      const list = rows();
      const to = moveFocus(onRow ? list.indexOf(target) : -1, e.key, list.length);
      e.preventDefault();
      if (to === "field") input.current?.focus();
      else if (to !== null) list[to]?.focus();
      return;
    }
    // Typing from a row goes back to the field, which then hears the key.
    if (onRow && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key.length === 1 || e.key === "Backspace")) {
      input.current?.focus();
    }
  }

  const crumbs = useMemo<BreadcrumbItem[]>(() => {
    const icon = <MagnifyingGlass size={13} />;
    const label = SEARCH_MODES.find((m) => m.id === mode)?.label;
    if (!mode || !label) return [{ label: "Search", icon }];
    const start = { label: "Search", href: SEARCH_HREF, icon };
    if (!type) return [start, { label }];
    return [start, { label, href: searchModeHref(mode) }, { label: typeCrumb(type) }];
  }, [mode, type]);

  const placeholder = type ? typePlaceholder(type) : mode ? MODE_INFO[mode].placeholder : START_PLACEHOLDER;

  const hints: Hint[] = showResults
    ? [
        { keys: "↑↓", label: "Move" },
        { keys: "↵", label: "Open" },
        { keys: shortcut("mod+Enter"), label: "New tab", optional: true },
        { keys: "esc", label: "Clear", optional: true },
      ]
    : mode === "types"
      ? [
          { keys: "↑↓", label: "Move" },
          { keys: "↵", label: "Open" },
          { keys: shortcut("mod+Enter"), label: "New tab", optional: true },
          { keys: "esc", label: query ? "Clear" : type ? "Back to Types" : "Back", optional: true },
        ]
    : mode === "content"
      ? [
          { keys: "↑↓", label: "Move" },
          { keys: "↵", label: "Open beside" },
          { keys: shortcut("mod+Enter"), label: "New tab", optional: true },
          { keys: "esc", label: query ? "Clear" : "Back", optional: true },
        ]
    : mode === "subjects"
      ? [
          { keys: "←↑↓→", label: "Move" },
          { keys: "↵", label: "Open Overview" },
          { keys: shortcut("mod+Enter"), label: "New tab", optional: true },
          { keys: "esc", label: query ? "Clear" : "Back", optional: true },
        ]
    : mode === "goto"
      ? [
          { keys: "↑↓", label: "Move" },
          { keys: "↵", label: "Go" },
          { keys: shortcut("mod+Enter"), label: "New tab", optional: true },
          { keys: "esc", label: query ? "Clear" : "Back", optional: true },
        ]
      : [
          { keys: "↓", label: "Pick a mode" },
          { keys: "↵", label: "Open" },
          ...(query ? [{ keys: "esc", label: "Clear", optional: true }] : []),
          { keys: shortcut("mod+K"), label: "Focus the field", optional: true },
        ];

  return (
    <div
      ref={root}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="@container/pane flex h-full min-h-0 flex-col outline-none"
    >
      <PaneHeaderRow className="flex h-12 shrink-0 items-center gap-3 px-5">
        <PaneBreadcrumb items={crumbs} maxShown={3} />
      </PaneHeaderRow>

      <div className="shrink-0 px-5 pt-0.5 @max-[480px]/pane:px-3">
        <label
          className="flex h-[42px] cursor-text items-center gap-2.5 rounded-lg bg-card pl-[13px] pr-[9px] shadow-[0_0_0_1px_var(--color-border)] transition-shadow focus-within:shadow-[0_0_0_1.5px_var(--color-brand),0_0_0_5px_var(--color-brand-muted)]"
        >
          <MagnifyingGlass size={16} className="shrink-0 text-muted-foreground" />
          <input
            ref={input}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            aria-label={placeholder.replace("…", "")}
            placeholder={placeholder}
            // See docs/ui.md: no `md:` size on a field.
            className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-muted-foreground"
          />
          {query ? (
            <button
              type="button"
              tabIndex={-1}
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                input.current?.focus();
              }}
              className="flex size-6 shrink-0 items-center justify-center rounded-full text-ink-700 hover:bg-accent"
            >
              <X size={11} />
            </button>
          ) : (
            <span aria-hidden className="flex shrink-0">
              <KeyCap className="px-[7px] py-[5px] text-[11px] font-semibold text-ink-700">{shortcut("mod+K")}</KeyCap>
            </span>
          )}
        </label>
      </div>

      <NavStop.Provider value={{ stop, setStop }}>
        <div
          className="sr-list min-h-0 flex-1 scroll-pb-4 scroll-pt-10 overflow-y-auto px-5 pb-5 pt-1 @max-[480px]/pane:px-3"
          aria-live="polite"
        >
          {mode === "types" ? (
            typeId ? (
              <TypePage key={typeId} id={typeId} query={query} onUse={takeSuggestion} onSuggestion={setModeSuggestion} />
            ) : (
              <TypesView query={query} onUse={takeSuggestion} onSuggestion={setModeSuggestion} />
            )
          ) : mode === "content" ? (
            <ContentView query={query} onUse={takeSuggestion} onSuggestion={setModeSuggestion} />
          ) : mode === "subjects" ? (
            <SubjectsView query={query} onUse={takeSuggestion} onSuggestion={setModeSuggestion} />
          ) : mode === "goto" ? (
            <GotoView
              query={query}
              onUse={takeSuggestion}
              onSuggestion={setModeSuggestion}
              onSearchEverything={searchEverything}
            />
          ) : showResults ? (
            <>
              {suggestion && (
                <div className="mt-2">
                  <DidYouMean suggestion={suggestion} onUse={takeSuggestion} hint="tab" />
                </div>
              )}
              {sections.length === 0 ? (
                <p className="px-2.5 py-8 text-center text-[12.5px] text-muted-foreground">
                  Nothing in your library matches.
                </p>
              ) : (
                <ResultsView sections={sections} onPick={pick} />
              )}
            </>
          ) : (
            <StartView subjects={subjects} current={current} ready={!subjectsLoading} />
          )}
        </div>
      </NavStop.Provider>

      <SearchFooter hints={hints} />
    </div>
  );
}
