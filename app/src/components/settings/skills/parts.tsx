import type { ReactNode } from "react";
import { Info } from "@phosphor-icons/react";

import type { Provider } from "@/lib/harness";
import type { Extras, ExtrasOff, LastChat } from "@/lib/harness/extras";
import { providerLabel } from "@/lib/harness/registry";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ProviderMark } from "@/components/icons/ProviderMark";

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
 *  takes the slack, the last holds a row's switch and, for an installed
 *  skill, its Update and remove actions. */
export const SKILL_COLS = "grid grid-cols-[minmax(0,1fr)_88px_92px_128px] items-center gap-3 px-5";
export const SERVER_COLS = "grid grid-cols-[minmax(0,1fr)_190px_112px_92px_64px] items-center gap-3 px-5";

/** A group's header row: its label, what it holds, its "Turn all" action
 *  and its count. */
export function GroupHeader({
  label,
  note,
  count,
  action,
}: {
  label: string;
  note: string;
  count: number;
  action?: ReactNode;
}) {
  return (
    <div className="flex h-8 items-center gap-2 border-b border-border-subtle bg-surface/50 px-5">
      <span className="shrink-0 text-[11px] font-medium text-foreground">{label}</span>
      <span className="min-w-0 truncate text-[11px] text-muted-foreground">{note}</span>
      <span className="flex-1" />
      {action}
      <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{count}</span>
    </div>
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
 *  disabled, with `reason` in a tooltip its wrapper can be focused for. */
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
            className="inline-flex rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <Switch checked={on} disabled aria-hidden tabIndex={-1} />
          </span>
        </TooltipTrigger>
        {reason && <TooltipContent>{reason}</TooltipContent>}
      </Tooltip>
    );
  }
  return <Switch checked={on} onCheckedChange={onChange} aria-label={label} />;
}

/** The muted line a row's name carries: a feature that needs it, what else
 *  stops with it, or an agent that ignores its switch. */
export function RowHint({ children }: { children: ReactNode }) {
  return <span className="min-w-0 shrink-[3] truncate text-[11px] text-muted-foreground">· {children}</span>;
}

/** The toolbar's count: "17 of 79 on". */
export function OnCount({ on, total }: { on: number; total: number }) {
  return (
    <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
      {on} of {total} on
    </span>
  );
}

/** Said once a switch or an install has changed something in this visit.
 *  opencode reads its config only when its server starts, which the info
 *  mark beside it says, so the toolbar keeps to one line. */
export function AppliesNote({ opencode }: { opencode: boolean }) {
  return (
    <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
      Applies from your next message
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

const LAST_CHAT: Record<LastChat, ReactNode> = {
  connected: (
    <Badge variant="success" className="text-[11px]">
      Connected
    </Badge>
  ),
  "needs-sign-in": (
    <Badge variant="outline" className="text-[11px] text-muted-foreground">
      Needs sign-in
    </Badge>
  ),
  failed: (
    <Badge variant="destructive" className="text-[11px]">
      Failed
    </Badge>
  ),
  off: (
    <Badge variant="secondary" className="text-[11px]">
      Off
    </Badge>
  ),
};

/** What the last chat that reported its servers said about this one. */
export function LastChatBadge({ value }: { value: LastChat | null }) {
  return value ? LAST_CHAT[value] : <span className="text-[11px] text-muted-foreground">Not used yet</span>;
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
