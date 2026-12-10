import { createContext, useContext, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The list's one Tab stop: the row that last held focus (the first at the
 *  start), so Tab goes field → list and an arrow moves inside it. */
export const NavStop = createContext<{ stop: number; setStop: (i: number) => void }>({
  stop: 0,
  setStop: () => {},
});

interface NavRowProps {
  /** Position among every row on the page, for the arrow keys and the Tab stop. */
  index: number;
  lead: ReactNode;
  title: ReactNode;
  /** A second line under the title. */
  sub?: ReactNode;
  /** Keep `sub` to one line, cut with an ellipsis. */
  oneLine?: boolean;
  /** The right-hand column; under 440px of pane it moves under the title. */
  meta?: ReactNode;
  /** The route this row opens, so ⌘-click opens it in a tab
   *  (`app/src/lib/shell/newTabClicks.ts`). */
  href?: string;
  /** A mode row: a taller row with a boxed glyph. */
  mode?: boolean;
  /** The lead is a picture, not a 20px glyph, and sizes itself. */
  wideLead?: boolean;
  /** `newTab` is ⌘↵ or ⌘-click. */
  onOpen: (newTab: boolean) => void;
}

/**
 * One row of the Search tab: a real button that takes focus, so a screen
 * reader reads it as the arrows move. ↵ opens it, ⌘↵ opens a tab. The look is
 * `styles/search.css`; the pane's width, never the window's, decides the
 * narrow layout.
 */
export function NavRow({ index, lead, title, sub, oneLine, meta, href, mode, wideLead, onOpen }: NavRowProps) {
  const { stop, setStop } = useContext(NavStop);
  return (
    <button
      type="button"
      data-nav
      data-tab-href={href}
      tabIndex={index === stop ? 0 : -1}
      onFocus={() => setStop(index)}
      onClick={(e) => onOpen(e.metaKey || e.ctrlKey)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          onOpen(true);
        }
      }}
      className={cn(
        "sr-row flex w-full items-center gap-[11px] rounded-lg px-2.5 text-left outline-none",
        mode ? "min-h-[52px] gap-[13px] py-2.5" : "min-h-[38px] py-2",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex shrink-0 items-center justify-center text-muted-foreground",
          mode ? "size-8 rounded-lg bg-surface text-ink-700" : wideLead ? "" : "w-5",
        )}
      >
        {lead}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "sr-title block truncate text-[13px] text-foreground",
            mode && "font-display font-semibold",
          )}
        >
          {title}
        </span>
        {sub && (
          <span
            className={cn(
              "sr-sub block text-ink-700",
              mode ? "text-[12px]" : "mt-px text-[11.5px] leading-snug",
              oneLine && "truncate",
            )}
          >
            {sub}
          </span>
        )}
        {meta && (
          <span className="sr-sub mt-0.5 hidden text-[11px] text-ink-700 tabular-nums @max-[440px]/pane:block">
            {meta}
          </span>
        )}
      </span>
      {meta && (
        <span className="sr-sub shrink-0 text-[11px] tabular-nums text-ink-700 @max-[440px]/pane:hidden">
          {meta}
        </span>
      )}
      <span
        aria-hidden
        className="sr-en flex size-5 shrink-0 items-center justify-center rounded-md text-[11px] text-ink-700 shadow-[inset_0_0_0_1px_var(--color-border)] @max-[440px]/pane:hidden"
      >
        ↵
      </span>
    </button>
  );
}

/** A small heading over a group of rows, with its count when it has one. */
export function GroupTitle({ id, children, count }: { id: string; children: ReactNode; count?: number }) {
  return (
    <h2 id={id} className="mb-1 mt-4 flex items-center gap-2 px-1 font-display text-[12.5px] font-semibold text-foreground first:mt-1">
      {children}
      {count != null && (
        <span className="rounded-full bg-surface px-[7px] py-px font-sans text-[11px] font-medium tabular-nums text-ink-700">
          {count}
        </span>
      )}
    </h2>
  );
}
