import type { ReactNode } from "react";
import {
  ArrowRight,
  CaretDown,
  CheckCircle,
  Info,
  Key,
  LockSimple,
  MinusCircle,
  WarningCircle,
  type Icon,
} from "@phosphor-icons/react";

import type { Provider } from "@/lib/harness";
import {
  firstSentence,
  serverSite,
  type ExtraServer,
  type Extras,
  type ExtrasOff,
  type LastChat,
  type LastChatFilter,
} from "@/lib/harness/extras";
import { providerLabel } from "@/lib/harness/registry";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Fold } from "@/components/ui/Fold";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ProviderMark } from "@/components/icons/ProviderMark";
import { TRANSPORT_ICON, TRANSPORT_LABEL } from "./glyphs";
import { ShippedIcon } from "./ShippedIcon";
import { useSiteIcon } from "./siteIcons";

/** What a tab needs to switch rows: the write, and what to say about it. */
export interface Switching {
  setOff: (off: ExtrasOff) => void;
  /** A switch has changed during this visit. */
  changed: boolean;
  writeError: string | null;
}

/** What the Skills tab needs to add and remove installed skills. */
export interface Installs {
  /** Rows an install answered with. */
  take: (extras: Extras) => void;
  /** Rejects with the reason it failed. */
  remove: (name: string) => Promise<void>;
}

/** Column templates shared by each table's header and rows; the first column
 *  takes the slack, the last holds a row's switch (under the header's on
 *  count), a plugin's row its `PluginJump` instead, and an installed skill's
 *  its Update and remove actions too. */
export const SKILL_COLS = "grid grid-cols-[minmax(0,1fr)_92px_128px] items-center gap-3 px-5";
export const SERVER_COLS = "grid grid-cols-[minmax(0,1fr)_190px_124px_92px_92px] items-center gap-3 px-5";

/** A fold caret in a row's left padding, so every row's glyph keeps one
 *  column whether or not the row opens. */
export const GUTTER_CARET = "pointer-events-none absolute left-[5px] shrink-0 text-muted-foreground";

/** The glyph a row leads with, in the row's own on or off tone: the icon
 *  the row's folder ships (`src`) when it has one, else `icon`. */
export function RowGlyph({
  icon: Glyph,
  src,
  on,
  label,
}: {
  icon: Icon;
  src?: string | null;
  on: boolean;
  label?: string;
}) {
  const glyph = src ? (
    <ShippedIcon src={src} on={on} />
  ) : (
    <Glyph size={16} aria-hidden className={cn("shrink-0", on ? "text-foreground/80" : "text-muted-foreground/60")} />
  );
  if (!label) return <span className="mt-px inline-flex shrink-0">{glyph}</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="img" aria-label={label} className="mt-px inline-flex shrink-0">
          {glyph}
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** A server's glyph: its site's own icon once fetched (`useSiteIcon`), else
 *  how it runs; either way named for how it runs. */
export function ServerGlyph({ server, on }: { server: Pick<ExtraServer, "transport" | "runs">; on: boolean }) {
  const src = useSiteIcon(serverSite(server));
  return (
    <RowGlyph icon={TRANSPORT_ICON[server.transport]} src={src} on={on} label={TRANSPORT_LABEL[server.transport]} />
  );
}

/** A group band's glyph: filled, where a row's is an outline. */
export function GroupGlyph({ icon: Glyph }: { icon: Icon }) {
  return <Glyph size={16} weight="fill" aria-hidden className="shrink-0 text-foreground" />;
}

/**
 * A group of rows under its header: a band that stays at the top of the
 * table while its rows scroll under it, and folds them away. The band is the
 * fold's button up to `action`, which sits beside it, never inside. It says
 * the group's name, how many rows it shows, what it holds, and how many are on.
 */
export function Group({
  label,
  note,
  count,
  on,
  icon,
  open,
  onToggle,
  action,
  children,
}: {
  label: string;
  note: string;
  count: number;
  /** Rows on, counted as `count` is. */
  on: number;
  /** A 16px glyph, as `GroupGlyph` draws one. */
  icon: ReactNode;
  open: boolean;
  onToggle: () => void;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={label}>
      <div className="sticky top-0 z-10 flex h-9 items-center gap-3 border-b border-border bg-surface-raised pr-5">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="relative flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2.5 pl-5 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/25"
        >
          <CaretDown
            size={10}
            weight="bold"
            aria-hidden
            className={cn(GUTTER_CARET, "transition-transform will-change-transform", !open && "-rotate-90")}
          />
          {icon}
          <span className="shrink-0 font-display text-[12.5px] font-semibold text-foreground">{label}</span>
          <span className="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-foreground/10 px-1.5 text-[10.5px] font-medium text-foreground/80 tabular-nums">
            {count}
          </span>
          <span className="min-w-0 truncate text-[11px] text-muted-foreground">{note}</span>
        </button>
        <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{on} on</span>
        {action}
      </div>
      <Fold open={open}>
        <div className="divide-y divide-border-subtle border-b border-border-subtle">{children}</div>
      </Fold>
    </section>
  );
}

/** "Turn all off" or "Turn all on": the one that will happen, as quiet text. */
export function GroupToggle({ group, turn, onTurn }: { group: string; turn: "off" | "on"; onTurn: () => void }) {
  return (
    <button
      type="button"
      onClick={onTurn}
      aria-label={`Turn every switchable row in ${group} ${turn}`}
      className="shrink-0 cursor-pointer rounded-sm text-[11px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      Turn all {turn}
    </button>
  );
}

/** A row's switch, named for the row. One that is fixed shows its state,
 *  disabled behind a lock, with `reason` in a tooltip its wrapper can be
 *  focused for. */
export function RowSwitch({
  name,
  on,
  onChange,
  reason,
}: {
  name: string;
  on: boolean;
  onChange?: (on: boolean) => void;
  reason?: string | null;
}) {
  const label = `Use ${name} in Oculus chats`;
  if (!onChange) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            tabIndex={0}
            aria-label={reason ? `${label}: ${on ? "on" : "off"}. ${reason}` : label}
            className="inline-flex items-center gap-1.5 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {reason && <LockSimple size={11} aria-hidden className="shrink-0 text-muted-foreground/70" />}
            <Switch checked={on} disabled aria-hidden tabIndex={-1} />
          </span>
        </TooltipTrigger>
        {reason && <TooltipContent>{reason}</TooltipContent>}
      </Tooltip>
    );
  }
  return <Switch checked={on} onCheckedChange={onChange} aria-label={label} />;
}

/** A row's short line: the first sentence, two lines at most. `line-clamp-2`
 *  sets its own display, so nothing here may add `block`. */
export function Summary({ text }: { text: string }) {
  const line = firstSentence(text);
  return line ? <div className="line-clamp-2 text-[11px] text-muted-foreground">{line}</div> : null;
}

/** The muted line a row's name carries: a feature that needs it, what else
 *  stops with it, or an agent that ignores its switch. */
export function RowHint({ children }: { children: ReactNode }) {
  return <span className="min-w-0 shrink-[3] truncate text-[11px] text-muted-foreground">· {children}</span>;
}

/** The table's count, heading the column of switches: "17 of 79 on". */
export function OnCount({ on, total }: { on: number; total: number }) {
  return (
    <span className="shrink-0 justify-self-end text-[11px] font-medium whitespace-nowrap text-muted-foreground tabular-nums">
      {on} of {total} on
    </span>
  );
}

/** A table's first column label, with `AppliesNote` at the column's far
 *  end once something changed: by the switches, and off the toolbar, whose
 *  controls would otherwise wrap when it appears. */
export function LeadHeader({ label, changed, opencode }: { label: string; changed: boolean; opencode: boolean }) {
  return (
    <span className="flex min-w-0 items-center justify-between gap-3">
      <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
      {changed && <AppliesNote opencode={opencode} />}
    </span>
  );
}

/** Said once a switch or an install has changed something in this visit.
 *  opencode reads its config only when its server starts, which the info
 *  mark beside it says, so the note keeps to one line. */
export function AppliesNote({ opencode }: { opencode: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
      <span className="truncate">Applies from your next message</span>
      {opencode && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              tabIndex={0}
              role="img"
              aria-label="opencode takes it when it next starts"
              className="inline-flex rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <Info size={12} />
            </span>
          </TooltipTrigger>
          <TooltipContent>opencode takes it when it next starts.</TooltipContent>
        </Tooltip>
      )}
    </span>
  );
}

/** One mark per agent that loads the row, each named in a tooltip. */
export function AgentMarks({ agents }: { agents: readonly Provider[] }) {
  if (agents.length === 0) return <span className="text-[11px] text-muted-foreground">None</span>;
  return (
    <span className="flex items-center gap-1.5">
      {agents.map((a) => (
        <Tooltip key={a}>
          <TooltipTrigger asChild>
            <span role="img" aria-label={providerLabel(a)} className="inline-flex shrink-0">
              <ProviderMark provider={a} className="size-3.5" />
            </span>
          </TooltipTrigger>
          <TooltipContent>{providerLabel(a)}</TooltipContent>
        </Tooltip>
      ))}
    </span>
  );
}

/** Each answer a last chat gave: its word, its glyph and its badge's tone. */
export const LAST_CHAT: Record<
  LastChatFilter,
  { label: string; icon: Icon | null; variant: "success" | "outline" | "destructive" | "secondary" | null }
> = {
  connected: { label: "Connected", icon: CheckCircle, variant: "success" },
  "needs-sign-in": { label: "Needs sign-in", icon: Key, variant: "outline" },
  failed: { label: "Failed", icon: WarningCircle, variant: "destructive" },
  off: { label: "Off", icon: MinusCircle, variant: "secondary" },
  unused: { label: "Not used yet", icon: null, variant: null },
};

/** What the last chat that reported its servers said about this one. */
export function LastChatBadge({ value }: { value: LastChat | null }) {
  const { label, icon: Glyph, variant } = LAST_CHAT[value ?? "unused"];
  if (!variant) return <span className="text-[11px] text-muted-foreground">{label}</span>;
  return (
    <Badge variant={variant} className={cn("text-[11px]", variant === "outline" && "text-muted-foreground")}>
      {Glyph && <Glyph weight="fill" aria-hidden />}
      {label}
    </Badge>
  );
}

/** Why an agent's list may be short (not asked, did not answer), once,
 *  under the rows. */
export function AgentNotes({ notes }: { notes: readonly { provider: Provider; note: string }[] }) {
  if (notes.length === 0) return null;
  return (
    <div className="space-y-1 px-5 py-3 text-xs text-muted-foreground">
      {notes.map(({ provider, note }) => (
        <p key={provider} className="flex items-start gap-1.5">
          <ProviderMark provider={provider} mono className="mt-px size-3 shrink-0" />
          <span className="sr-only">{providerLabel(provider)}: </span>
          <span>{note}</span>
        </p>
      ))}
    </div>
  );
}

/** What a plugin's skills or server end their row in, where another row has
 *  its switch: "View plugin", quiet text as a group's "Turn all" is, which
 *  shows that plugin's row on the Plugins tab (`onOpen`). The row already
 *  names the plugin, so only a screen reader hears `label`. */
export function PluginJump({ label, onOpen }: { label: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`View the ${label} plugin`}
      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-sm text-[11px] whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      View plugin
      <ArrowRight size={11} aria-hidden className="shrink-0" />
    </button>
  );
}

/** The tint over the row a `PluginJump` landed on (`reveal-hint`,
 *  `utilities.css`), inside a `relative` row; `onDone` once it has faded. */
export function RevealHint({ onDone }: { onDone: () => void }) {
  return <span aria-hidden data-reveal-hint onAnimationEnd={onDone} className="reveal-hint pointer-events-none absolute inset-0" />;
}

/** A failure said under the toolbar, the rows kept below it: a refresh that
 *  failed (with Try again), or a switch that did not save. */
export function InlineError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-y border-border-subtle bg-destructive/5 px-5 py-2 text-xs text-destructive"
    >
      <span data-selectable className="min-w-0 flex-1">
        {message}
      </span>
      {onRetry && (
        <Button variant="outline" size="xs" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
