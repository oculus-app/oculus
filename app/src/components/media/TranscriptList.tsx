import { useCallback, useMemo, useState, type ReactNode } from "react";
import { DidYouMean } from "@/components/ui/search/DidYouMean";
import { useDidYouMean } from "@/hooks/find/useDidYouMean";
import { useLibraryVocabulary } from "@/hooks/find/useLibraryVocabulary";
import { cn } from "@/lib/utils";
import type { TranscriptSearch } from "@/hooks/lectures/useTranscriptSearch";
import { fmtClockSecs, type Cue } from "@/lib/lectures/media";
import { FollowList } from "@/components/media/FollowList";
import { Highlight, MarkedRuns } from "@/components/media/follow/Highlight";
import { SearchField } from "@/components/media/follow/SearchField";
import { bandShape, markedCues, phraseRanges, type LectureMark } from "@/lib/lectures/mark";

export interface TranscriptListProps {
  cues: Cue[];
  activeCueIdx: number;
  /** `useTranscriptSearch` over `cues`, held by the dock so a query outlives
   *  a visit to another tab. */
  search: TranscriptSearch;
  /** The dock is open — the list stays mounted either way. */
  open: boolean;
  /** This tab is in front. */
  active: boolean;
  onSeek: (seconds: number) => void;
  /** The list is tracking playback rather than being read by hand. */
  following: boolean;
  /** A hand-scroll pushed the playing cue out of frame — stop following. */
  onScrollAway: () => void;
  /** Resume following and snap back to the playing cue. */
  onBackToLive: () => void;
  /** A passage to band and centre (a lecture opened at a moment). */
  mark?: LectureMark;
  /** The row under the tabs for `mark`; its Back to match calls `onBack`. */
  chip?: (onBack: () => void) => ReactNode;
}

/** The Transcript tab's cue list: search, then cue space mapped to
 *  `FollowList` row space. */
export function TranscriptList({
  cues,
  activeCueIdx,
  search,
  open,
  active,
  onSeek,
  following,
  onScrollAway,
  onBackToLive,
  mark,
  chip,
}: TranscriptListProps) {
  const { query, setQuery, needle, searching, rows, followIdx, hasMatchesFor } = search;
  // Only words the lectures say, and only a correction this lecture has.
  const vocabulary = useLibraryVocabulary(needle.length >= 4)?.lectures;
  const suggestion = useDidYouMean(needle, vocabulary, hasMatchesFor);
  // The virtualizer keys its measurement memo by this function identity.
  const getCueKey = useCallback((row: number) => rows[row], [rows]);

  // Lines overlapping the mark, found once per transcript and mark.
  const band = useMemo(() => (mark ? markedCues(cues, mark) : null), [cues, mark]);
  const [again, setAgain] = useState(0);
  const firstRow = band ? rows.indexOf(band.first) : -1;
  const reveal = useMemo(
    () => (mark ? { row: firstRow, key: `${mark.seq}:${again}` } : undefined),
    [mark, firstRow, again],
  );

  return (
    <>
      {mark && chip?.(() => {
        onSeek(mark.from);
        setAgain((n) => n + 1);
      })}
      <SearchField
        value={query}
        onChange={setQuery}
        placeholder="Search"
        count={searching ? rows.length : undefined}
      />
      {suggestion && (
        <div className="shrink-0 px-1.5 pt-1">
          <DidYouMean variant="pill" suggestion={suggestion} onUse={setQuery} />
        </div>
      )}
      <FollowList
        count={rows.length}
        followIdx={followIdx}
        // Keyed by cue index so measured heights survive filtering.
        getItemKey={getCueKey}
        open={open}
        active={active}
        following={following}
        onScrollAway={onScrollAway}
        onBackToLive={onBackToLive}
        resetKey={needle}
        reveal={reveal}
        overlay={searching && rows.length === 0 ? "No matches" : undefined}
        renderRow={(row, item, measure) => {
          const cueIdx = rows[row];
          const cue = cues[cueIdx];
          const playing = cueIdx === activeCueIdx;
          // Rounded where the band begins and ends in the list, as it is drawn.
          const { marked, top: bandTop, end: bandEnd, labelled: bandStart } = bandShape(rows, row, band);
          return (
            <div
              role="button"
              tabIndex={0}
              data-index={item.index}
              ref={measure}
              onClick={() => {
                // A drag-select ends in a click; it selects, it does not seek.
                if (window.getSelection()?.isCollapsed !== false) onSeek(cue.start);
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                onSeek(cue.start);
              }}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${item.start}px)`,
              }}
              className={cn(
                "cursor-pointer text-left text-[11px] px-2 py-1 flex gap-2 items-start outline-none focus-visible:ring-1 focus-visible:ring-ring",
                marked
                  ? cn(
                      "before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-brand",
                      bandTop && "rounded-t",
                      bandEnd && "rounded-b",
                    )
                  : "rounded",
                playing
                  ? marked
                    ? "bg-brand/25 text-brand"
                    : "bg-brand/12 text-brand"
                  : marked
                    ? "bg-brand/15 text-foreground"
                    : "text-muted-foreground hover:text-foreground hover:bg-surface",
              )}
            >
              <span className="tabular-nums text-[10px] shrink-0 pt-px w-10 opacity-60">
                {fmtClockSecs(Math.floor(cue.start))}
              </span>
              <span data-selectable className="flex-1">
                {bandStart && <span className="sr-only">Matched passage. </span>}
                {needle || !marked || !mark?.phrase ? (
                  <Highlight text={cue.text} needle={needle} />
                ) : (
                  <MarkedRuns text={cue.text} ranges={phraseRanges(cue.text, mark.phrase)} />
                )}
              </span>
            </div>
          );
        }}
      />
    </>
  );
}
