import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Check, MagnifyingGlass } from "@phosphor-icons/react";

import { useScrollFade } from "@/hooks/ui/useScrollFade";
import { cn } from "@/lib/utils";
import { LanguageIcon } from "./LanguageIcon";
import { useLanguageUses } from "./languageUse";
import { isCurrent, markFor, type PickerLanguage, type ResolvedLanguage } from "./languages";
import { pickerRows } from "./order";

/**
 * The one list a code block's language is chosen from, in its header's
 * picker and in the + menu's Code block submenu: a search field over a
 * listbox of marks and names, in `pickerRows`' order (the default first,
 * then the languages this student writes in). The field keeps focus; arrows
 * move the highlight, Enter picks. Its host sizes it: a flex column whose
 * height is clamped to the room it has, the list shrinking first.
 */
export function LanguageList({
  first,
  hint,
  current,
  onPick,
}: {
  /** The language a new block opens with, listed first with no query. */
  first?: PickerLanguage;
  /** The muted word beside `first`, saying why it is first. */
  hint?: string;
  /** The block's language, checked and highlighted at open. */
  current?: ResolvedLanguage;
  /** The fence tag to write; empty for plain text. */
  onPick: (tag: string) => void;
}) {
  const [query, setQuery] = useState("");
  const uses = useLanguageUses((s) => s.uses);
  const shown = pickerRows(query, uses, first);
  const at = current ? Math.max(0, shown.findIndex((l) => isCurrent(l, current))) : 0;
  const [index, setIndex] = useState(at);
  const list = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const clamped = Math.min(index, Math.max(0, shown.length - 1));
  /** The first row is the default, set apart, only with no query. */
  const leads = !query.trim() && !!first;
  useScrollFade(list);

  // Opening, a new query and the arrow keys scroll the list; the pointer never
  // does, or a row it touches at the edge would slide the list under it.
  const row = (i: number) => list.current?.querySelector<HTMLElement>(`[data-index="${i}"]`);
  const reveal = (i: number) => row(i)?.scrollIntoView({ block: "nearest" });

  // Opening shows the highlighted row once, in the middle, clear of the
  // edges' fades. Offsets, since the opening spring scales the rects.
  useEffect(() => {
    const el = list.current;
    const target = row(at);
    if (el && target && at > 0) el.scrollTop = target.offsetTop - (el.clientHeight - target.offsetHeight) / 2;
  }, []);
  // A new query starts at its first row.
  useEffect(() => {
    if (!query) return;
    setIndex(0);
    reveal(0);
  }, [query]);

  // The pointer picks a row by moving over it. WebKit also sends a mousemove
  // when rows scroll under a still pointer; that one keeps the highlight.
  const hover = (e: MouseEvent, i: number) => {
    const last = pointer.current;
    pointer.current = { x: e.clientX, y: e.clientY };
    if (last?.x === e.clientX && last.y === e.clientY) return;
    setIndex(i);
  };

  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    // A menu around the field would take its keys (typeahead, moving focus
    // to a row). Escape and Tab go on, and so does ArrowLeft in an empty
    // field, which takes a submenu back to its parent.
    if (!(e.key === "Escape" || e.key === "Tab" || (e.key === "ArrowLeft" && !query))) e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!shown.length) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      const next = (clamped + step + shown.length) % shown.length;
      setIndex(next);
      reveal(next);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const row = shown[clamped];
      if (row) onPick(row.tag);
    }
  };

  return (
    <>
      <div className="shrink-0 border-b border-border-subtle p-2">
        <div className="flex items-center gap-1.5 rounded-md bg-surface px-2 py-1">
          <MagnifyingGlass size={12} className="shrink-0 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={keys}
            placeholder="Search languages…"
            aria-label="Search languages"
            autoFocus
            className="w-full bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground outline-none"
          />
        </div>
      </div>
      {/* About six rows show before it scrolls; the host's clamp can make it shorter. */}
      <div
        ref={list}
        role="listbox"
        aria-label="Languages"
        className="relative max-h-[calc(6.5*1.75rem_+_0.5rem)] min-h-0 overflow-y-auto p-1"
      >
        {shown.map((l, i) => (
          <Fragment key={l.label}>
            <button
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={i === clamped}
              data-index={i}
              data-language={l.tag}
              // A press keeps focus in the field.
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={(e) => hover(e, i)}
              onClick={() => onPick(l.tag)}
              className={cn(
                "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-xs text-popover-foreground",
                i === clamped && "bg-accent",
              )}
            >
              <LanguageIcon mark={markFor(l.label) ?? markFor(l.tag)} className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{l.label}</span>
              {i === 0 && leads && hint && <span className="shrink-0 text-[11px] text-muted-foreground">{hint}</span>}
              {current && isCurrent(l, current) && <Check size={12} aria-label="Current" className="shrink-0" />}
            </button>
            {i === 0 && leads && <div role="separator" className="mx-1 my-1 h-px bg-border-subtle" />}
          </Fragment>
        ))}
        {!shown.length && <p className="px-2 py-1.5 text-xs text-muted-foreground">No matching language.</p>}
      </div>
    </>
  );
}
