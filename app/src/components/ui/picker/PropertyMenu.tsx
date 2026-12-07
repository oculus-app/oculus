import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { MagnifyingGlass } from "@phosphor-icons/react";

import { useScrollFade } from "@/hooks/ui/useScrollFade";
import { KeyCap } from "../KeyCap";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "../popover";
import { PickerRow, type RowCheck } from "./PickerRow";
import { landable, pickerKey, usePickerList, type PickerItem } from "./usePickerList";

type Common = {
  /** Opens the menu on click; usually a {@link PropertyButton}. Optional with `open`. */
  trigger?: ReactElement;
  /** Places the menu by this element instead of the trigger (a row, the bulk bar). */
  anchor?: RefObject<HTMLElement | null>;
  /** Controlled open state, so a key elsewhere can open it. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  items: PickerItem[];
  /** The search field's placeholder, e.g. "Change status…". */
  placeholder?: string;
  /** The key that opens this picker, drawn in the field; the caller binds it. */
  shortcut?: string;
  /** The field's glyph in place of the magnifier (a calendar for dates). */
  fieldIcon?: ReactNode;
  /** 1–9 pick the first nine rows while the query is empty. */
  numbered?: boolean;
  /** Typed values (dates) for a query, listed first. */
  parse?: (query: string) => PickerItem[];
  /** `false` keeps every item listed whatever the query, which then only feeds `parse`. */
  filter?: boolean;
  /** Sections folded behind their heading while the query is empty, such as "Archived". */
  foldable?: string[];
  /** Offers `Create "query"` when no label equals the query. A rejection is shown in the menu. */
  onCreate?: (query: string) => void | Promise<unknown>;
  /** A line under the list: a hint or {@link PickerKeys}. */
  footer?: ReactNode;
  /** Shown when nothing matches and nothing can be created. */
  emptyText?: string;
  /** Replaces the field and list in the same popover (a calendar after "Pick a date…"). */
  view?: ReactNode;
  /** Esc while `view` shows calls this instead of closing. */
  onBack?: () => void;
  /** Esc on an empty query calls this instead of closing: a list another list
   *  opened (Filter's values) goes back to it. */
  escapeTo?: () => void;
  /** A new key starts the field and list afresh, for a menu that swaps its items. */
  listKey?: string;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  /** Fixed; the menu never grows past it. */
  width?: number;
  /** Names the list for assistive tech; defaults to the placeholder. */
  label?: string;
};

type Single = {
  value: string | null;
  /** Picks and closes; returns `false` to stay open (to show a `view`). Not called for the current value. */
  onPick: (id: string) => boolean | void;
  onToggle?: never;
  mixed?: never;
};

type Multi = {
  value: string[];
  /** Adds (`on`) or removes a value; the menu stays open. */
  onToggle: (id: string, on: boolean) => void;
  /** Values some but not all of a selection hold: drawn as a dash, toggled on for all. */
  mixed?: string[];
  onPick?: never;
};

export type PropertyMenuProps = Common & (Single | Multi);

/** What a picker built on this hands through: open it from a key, place it by another element. */
export type PropertyMenuPlacement = Pick<Common, "open" | "onOpenChange" | "anchor" | "side" | "align">;

/**
 * The one picker for a property: a search field over a list, on a portalled
 * popover of fixed width. Typing ranks the items, ↑/↓ (⌃N/⌃P, Tab) move and
 * wrap, Enter picks, 1–9 pick a numbered row, Esc clears then closes. A
 * single picker closes on a pick; a multi picker (an array `value`) toggles
 * and stays open. docs/ui.md#a-property-is-picked-from-a-propertymenu.
 */
export function PropertyMenu(props: PropertyMenuProps) {
  const { trigger, anchor, side, align = "start", width = 264 } = props;
  const [own, setOwn] = useState(false);
  const open = props.open ?? own;
  const setOpen = (next: boolean) => {
    if (props.open === undefined) setOwn(next);
    props.onOpenChange?.(next);
  };
  // Esc belongs to the body while it has a query or a view to leave.
  const escape = useRef<((e: globalThis.KeyboardEvent) => void) | null>(null);
  // Where focus was when it opened: a row that opened it by key gets it back.
  const before = useRef<HTMLElement | null>(null);
  const outside = useRef(false);
  // A swapped list or a closed view drops focus with the old field: give it to the new one.
  const content = useRef<HTMLDivElement>(null);
  const shown = `${props.listKey ?? ""}|${props.view ? "view" : "list"}`;
  const lastShown = useRef(shown);
  useEffect(() => {
    if (lastShown.current === shown) return;
    lastShown.current = shown;
    if (open) content.current?.querySelector<HTMLElement>("[data-picker-focus]")?.focus({ preventScroll: true });
  }, [shown, open]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {trigger && <PopoverTrigger asChild>{trigger}</PopoverTrigger>}
      {anchor && <PopoverAnchor virtualRef={anchor as RefObject<HTMLElement>} />}
      <PopoverContent
        ref={content}
        side={side}
        align={align}
        collisionPadding={8}
        style={{ width }}
        className="flex max-h-[min(var(--radix-popover-content-available-height),26rem)] flex-col overflow-hidden p-0"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          outside.current = false;
          const was = document.activeElement;
          before.current = was instanceof HTMLElement && was !== document.body ? was : null;
          (e.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>("[data-picker-focus]")?.focus();
        }}
        onEscapeKeyDown={(e) => escape.current?.(e)}
        onInteractOutside={() => {
          outside.current = true;
        }}
        onCloseAutoFocus={(e) => {
          const back = before.current;
          if (outside.current) e.preventDefault();
          else if (back?.isConnected) {
            e.preventDefault();
            back.focus({ preventScroll: true });
          }
        }}
      >
        <PickerBody key={props.listKey} {...props} escape={escape} close={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

function PickerBody(props: PropertyMenuProps & { escape: RefObject<((e: globalThis.KeyboardEvent) => void) | null>; close: () => void }) {
  const { items, numbered, parse, filter, foldable, onCreate, placeholder, shortcut, fieldIcon, footer, view, onBack, escapeTo, close } = props;
  const multi = Array.isArray(props.value);
  const values = props.value == null ? [] : Array.isArray(props.value) ? props.value : [props.value];
  const list = usePickerList({ items, numbered, parse, filter, foldable, creatable: !!onCreate, value: props.value });
  const { query, setQuery, rows, active, setActive, toggleFold } = list;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  useScrollFade(listRef, "y", !!view);

  props.escape.current = (e) => {
    if (view && onBack) {
      e.preventDefault();
      onBack();
    } else if (!view && pickerKey({ key: "Escape" }, { query, rows, active, multi, hasValue: !!values.length })?.type === "clear") {
      e.preventDefault();
      setQuery("");
    } else if (!view && escapeTo) {
      e.preventDefault();
      escapeTo();
    }
  };

  const checkOf = (id: string): RowCheck => (values.includes(id) ? true : multi && props.mixed?.includes(id) ? "mixed" : false);

  const create = async (name: string) => {
    if (!onCreate || pending) return;
    setError(null);
    setPending(true);
    try {
      await onCreate(name);
      if (multi) setQuery("");
      else close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPending(false);
    }
  };

  const pick = (index: number) => {
    const row = rows[index];
    if (!landable(row)) return;
    setActive(index);
    if (row.kind === "fold") return toggleFold(row.section);
    if (row.kind === "create") return void create(row.name);
    if (row.kind !== "item") return;
    const id = row.item.id;
    if (props.onToggle) return props.onToggle(id, checkOf(id) !== true);
    if (!row.parsed && id === props.value) return close();
    if (props.onPick?.(id) !== false) close();
  };

  // A row's top and bottom stay clear of the list's faded edges.
  const reveal = (index: number) => {
    const el = listRef.current;
    const row = el?.querySelector<HTMLElement>(`[data-index="${index}"]`);
    if (!el || !row) return;
    const margin = 12;
    if (row.offsetTop - margin < el.scrollTop) el.scrollTop = row.offsetTop - margin;
    else if (row.offsetTop + row.offsetHeight + margin > el.scrollTop + el.clientHeight) {
      el.scrollTop = row.offsetTop + row.offsetHeight + margin - el.clientHeight;
    }
  };

  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    const action = pickerKey(
      { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing },
      { query, rows, active, multi, hasValue: !!values.length },
    );
    // Esc arrives through the popover's own listener.
    if (!action || action.type === "clear" || action.type === "close") return;
    e.preventDefault();
    if (action.type === "move") {
      setActive(action.to);
      reveal(action.to);
    } else if (action.type === "pick") pick(action.row);
    else if (action.type === "remove-last") props.onToggle?.(values[values.length - 1], false);
  };

  // The pointer picks a row by moving over it. WebKit also sends a mousemove
  // when rows scroll under a still pointer; that one keeps the highlight.
  const hover = (e: MouseEvent, index: number) => {
    const last = pointer.current;
    pointer.current = { x: e.clientX, y: e.clientY };
    if (last?.x === e.clientX && last.y === e.clientY) return;
    if (landable(rows[index])) setActive(index);
  };

  if (view) return <div className="min-h-0 overflow-y-auto">{view}</div>;

  return (
    <>
      <div className="flex h-[38px] shrink-0 items-center gap-2 border-b border-border-subtle bg-surface pr-2 pl-3">
        <span className="flex shrink-0 text-muted-foreground">{fieldIcon ?? <MagnifyingGlass size={14} />}</span>
        <input
          data-picker-focus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setError(null);
          }}
          onKeyDown={keys}
          placeholder={placeholder}
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={landable(rows[active]) ? `${listId}-${active}` : undefined}
          aria-label={props.label ?? placeholder}
          spellCheck={false}
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
        />
        {shortcut && <KeyCap>{shortcut}</KeyCap>}
      </div>
      <div
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label={props.label ?? placeholder}
        aria-multiselectable={multi || undefined}
        className="relative min-h-0 overflow-y-auto p-1"
      >
        {rows.map((row, index) => (
          <PickerRow
            key={row.kind === "item" ? `${row.parsed ? "parsed" : "item"}:${row.item.id}` : `${row.kind}:${row.kind === "create" ? "" : row.section}`}
            row={row}
            id={`${listId}-${index}`}
            index={index}
            active={index === active}
            multi={multi}
            check={row.kind === "item" && !row.parsed ? checkOf(row.item.id) : false}
            pending={pending}
            onHover={hover}
            onPick={pick}
          />
        ))}
        {!rows.length && <p className="px-2 py-1.5 text-[12px] text-muted-foreground">{props.emptyText ?? "No matches"}</p>}
      </div>
      {error && <p className="shrink-0 px-3 pb-2 text-[11.5px] text-destructive">{error}</p>}
      {footer && (
        <div className="flex shrink-0 items-center gap-1 border-t border-border-subtle px-3 py-[7px] text-[11.5px] text-muted-foreground">
          {footer}
        </div>
      )}
    </>
  );
}

/** The footer's usual line: `↑ ↓ move · ↵ {pick} · esc`. */
export function PickerKeys({ pick }: { pick: string }) {
  return (
    <>
      <KeyCap>↑</KeyCap>
      <KeyCap>↓</KeyCap>
      <span>move ·</span>
      <KeyCap>↵</KeyCap>
      <span className="min-w-0 truncate">{pick} ·</span>
      <KeyCap>esc</KeyCap>
    </>
  );
}
