import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Check, MagnifyingGlass } from "@phosphor-icons/react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { LanguageIcon } from "./LanguageIcon";
import { isCurrent, markFor, searchLanguages, type PickerLanguage, type ResolvedLanguage } from "./languages";

/**
 * A code block's language picker: a search field over the languages, each a
 * row of its mark and name, the current one checked. Arrows move, Enter
 * picks, Escape closes; `onClosed` runs as it shuts, to give the caller back
 * its focus.
 */
export function LanguagePicker({
  current,
  onPick,
  onClosed,
  children,
}: {
  current: ResolvedLanguage;
  /** The fence tag to write; empty for plain text. */
  onPick: (tag: string) => void;
  onClosed?: () => void;
  /** The trigger. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) onClosed?.();
      }}
    >
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        className="w-56 p-0"
        onCloseAutoFocus={(e) => e.preventDefault()}
        data-language-picker=""
      >
        {open && (
          <PickerBody
            current={current}
            onPick={(tag) => {
              setOpen(false);
              onPick(tag);
              onClosed?.();
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function PickerBody({ current, onPick }: { current: ResolvedLanguage; onPick: (tag: string) => void }) {
  const [query, setQuery] = useState("");
  const shown = searchLanguages(query);
  const at = Math.max(0, shown.findIndex((l) => isCurrent(l, current)));
  const [index, setIndex] = useState(at);
  const list = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const clamped = Math.min(index, Math.max(0, shown.length - 1));

  // Opening, a new query and the arrow keys scroll the list; the pointer never
  // does, or a row it touches at the edge would slide the list under it.
  const reveal = (i: number) => {
    list.current?.querySelector<HTMLElement>(`[data-index="${i}"]`)?.scrollIntoView({ block: "nearest" });
  };

  // Opening shows the current language's row, once.
  useEffect(() => {
    reveal(at);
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

  const keys = (e: KeyboardEvent) => {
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
      <div className="border-b border-border-subtle px-2 py-2">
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
      <div ref={list} role="listbox" aria-label="Languages" className="max-h-64 overflow-y-auto py-1">
        {shown.map((l: PickerLanguage, i) => (
          <button
            key={l.label}
            type="button"
            role="option"
            aria-selected={i === clamped}
            data-index={i}
            onMouseMove={(e) => hover(e, i)}
            onClick={() => onPick(l.tag)}
            className={cn(
              "flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs",
              i === clamped ? "bg-accent text-foreground" : "text-muted-foreground",
            )}
          >
            <LanguageIcon mark={markFor(l.label) ?? markFor(l.tag)} className="size-3.5" />
            <span className="min-w-0 flex-1 truncate">{l.label}</span>
            {isCurrent(l, current) && <Check size={12} aria-label="Current" className="shrink-0 text-foreground" />}
          </button>
        ))}
        {!shown.length && <p className="px-3 py-1.5 text-xs text-muted-foreground">No matching language.</p>}
      </div>
    </>
  );
}
