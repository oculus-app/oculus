import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { CaretRight, DotsThree } from "@phosphor-icons/react";
import { navigateActive } from "@/lib/shell/tabRouters";
import { useScrollFade } from "@/hooks/ui/useScrollFade";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

export interface BreadcrumbItem {
  label: string;
  href?: string;
  /** Absent on a crumb whose icon would repeat one before it. */
  icon?: ReactElement;
  /** Turns the current leaf crumb into an inline rename control. */
  onRename?: (next: string) => void;
  /** Accessible label for the rename button/field. */
  renameLabel?: string;
}

/**
 * The current page keeps the available width; parents fold into the popover.
 * Sized as `PaneTrail`: small parents, the page itself at the title's size.
 */
/** `maxShown` crumbs show while the trail fits (the rest fold under "…"); a trail
 *  that does not fit folds to the last one. */
export function Breadcrumb({ items, maxShown = 2 }: { items: BreadcrumbItem[]; maxShown?: number }) {
  const nav = useRef<HTMLElement>(null);
  const measurement = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);

  useLayoutEffect(() => {
    const outer = nav.current;
    const natural = measurement.current;
    if (!outer || !natural) return;
    const measure = () => {
      if (outer.clientWidth > 0) setCompact(natural.getBoundingClientRect().width > outer.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    observer.observe(natural);
    return () => observer.disconnect();
  }, [items]);

  return (
    <nav ref={nav} aria-label="Breadcrumb" className="relative flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden text-[11px] text-muted-foreground">
      <BreadcrumbItems items={items} visible={compact ? 1 : maxShown} />
      {/* Measure the full trail independently of which parents are folded. */}
      <div ref={measurement} aria-hidden inert className="pointer-events-none invisible absolute top-0 left-0 flex w-max items-center gap-2.5 whitespace-nowrap">
        <BreadcrumbItems items={items} measure />
      </div>
    </nav>
  );
}

/** Also fits page headers whose leaf title is rendered beside the path. */
export function BreadcrumbItems({ items, trailing = false, visible = 2, measure = false }: {
  items: BreadcrumbItem[];
  trailing?: boolean;
  visible?: number;
  measure?: boolean;
}) {
  const hidden = items.slice(0, Math.max(0, items.length - visible));
  const shown = items.slice(hidden.length);
  return <>
    {hidden.length > 0 && <><BreadcrumbOverflow items={hidden} /><Separator /></>}
    {shown.map((item, index) => (
      <Fragment key={`${item.href ?? item.label}-${index}`}>
        <Crumb item={item} current={!trailing && index === shown.length - 1} measure={measure} />
        {(trailing || index < shown.length - 1) && <Separator />}
      </Fragment>
    ))}
  </>;
}

/** Inline-editable leaf title for headers and breadcrumbs. */
export function EditableTrailTitle({ title, label, icon, onRename, className }: {
  title: string;
  label?: string;
  icon?: ReactElement;
  onRename: (next: string) => void;
  className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const inputRef = useRef<HTMLInputElement>(null);
  const committed = useRef(false);

  useEffect(() => {
    if (!editing) setDraft(title);
  }, [title, editing]);

  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  const start = () => {
    committed.current = false;
    setDraft(title);
    setEditing(true);
  };

  const commit = () => {
    if (committed.current) return;
    committed.current = true;
    setEditing(false);
    const next = draft.trim();
    if (!next || next === title) {
      setDraft(title);
      return;
    }
    onRename(next);
  };

  const cancel = () => {
    committed.current = true;
    setEditing(false);
    setDraft(title);
  };

  if (editing) {
    return (
      <span className={`inline-flex min-w-0 max-w-full items-center gap-1.5 [&>svg]:shrink-0 ${className ?? ""}`}>
        {icon}
        <input
          ref={inputRef}
          aria-label={label ?? "Rename"}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
            if (e.key === "Escape") { e.preventDefault(); cancel(); }
          }}
          size={Math.max(draft.length, 4)}
          className="-mx-1 min-w-12 max-w-64 rounded bg-surface px-1 py-0.5 text-[13px] font-semibold text-foreground outline-none ring-1 ring-ring"
        />
      </span>
    );
  }

  return (
    <button
      type="button"
      title={`Rename ${title}`}
      aria-label={label ?? `Rename ${title}`}
      onClick={start}
      className={`-mx-1 inline-flex min-w-0 max-w-full cursor-text items-center gap-1.5 rounded px-1 py-0.5 text-left text-[13px] font-semibold text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring [&>svg]:shrink-0 ${className ?? ""}`}
    >
      {icon}
      <span className="min-w-0 truncate">{title}</span>
    </button>
  );
}

function Crumb({ item, current = false, measure = false, onNavigate }: {
  item: BreadcrumbItem;
  current?: boolean;
  measure?: boolean;
  onNavigate?: () => void;
}) {
  const content = <>{item.icon}<span className="min-w-0 truncate">{item.label}</span></>;
  const style = "flex min-w-0 items-center gap-1.5 rounded-sm outline-none [&>svg]:shrink-0 focus-visible:ring-2 focus-visible:ring-ring";
  if (item.href) {
    return (
      <button type="button" data-tab-href={item.href} title={item.label}
        onClick={() => { onNavigate?.(); navigateActive(item.href!); }}
        className={`${style} cursor-pointer text-left transition-colors hover:text-foreground`}>
        {content}
      </button>
    );
  }
  if (current && item.onRename && !measure) {
    return <EditableTrailTitle title={item.label} label={item.renameLabel} icon={item.icon} onRename={item.onRename} />;
  }
  return <span title={item.label} aria-current={current ? "page" : undefined}
    className={`${style} ${current ? "text-[13px] font-semibold text-foreground" : ""}`}>{content}</span>;
}

export function BreadcrumbOverflow({ items }: { items: BreadcrumbItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useScrollFade(ref);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label="Show parent pages" className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <DotsThree size={17} weight="bold" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto max-w-72 min-w-36 p-1">
        <div ref={ref} className="max-h-64 overflow-y-auto" aria-label="Parent pages">
          {/* Nearest parent first, the root last: the list reads back from the trail. */}
          {[...items].reverse().map((item, i) => <div key={`${item.href ?? item.label}-${i}`} className="rounded-md px-2 py-2 text-xs text-muted-foreground hover:bg-accent [&>button]:w-full">
            <Crumb item={item} onNavigate={() => setOpen(false)} />
          </div>)}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Separator() {
  return <CaretRight size={10} aria-hidden className="shrink-0 text-muted-foreground/50" />;
}
