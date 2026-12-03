import { useState, type ReactNode } from "react";
import { CaretDown, CaretRight, CircleNotch, Trash } from "@phosphor-icons/react";

import {
  firstSentence,
  ignoresHint,
  installedLine,
  pluginSummary,
  skillSourceLabel,
  type ExtraSkill,
  type SkillUpdate,
  type PluginMatch,
} from "@/lib/harness/extras";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconAction } from "@/components/settings/agents/opencode/parts";
import { Fold } from "@/components/ui/Fold";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AgentMarks, RowHint, RowSwitch, SKILL_COLS } from "./parts";

/** A row whose open action is a button laid over the whole row, under its
 *  cells, so the switch beside it is never a button inside a button. The
 *  cells let clicks through to it, except the agent marks (their tooltips)
 *  and the switch. */
function OpenableRow({
  label,
  expanded,
  onOpen,
  children,
}: {
  label: string;
  expanded?: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  return (
    <div className={cn(SKILL_COLS, "relative py-2 transition-colors hover:bg-surface/60")}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={expanded}
        onClick={onOpen}
        className="absolute inset-0 cursor-pointer outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/25"
      />
      {children}
    </div>
  );
}

/** Cells over an `OpenableRow` pass clicks through to it. */
const PASS = "pointer-events-none relative";
const CATCH = "pointer-events-auto";

/** A row's short line: the first sentence, two lines at most. `line-clamp-2`
 *  sets its own display, so nothing here may add `block`. */
function Summary({ text }: { text: string }) {
  const line = firstSentence(text);
  return line ? <div className="line-clamp-2 text-[11px] text-muted-foreground">{line}</div> : null;
}

function SourceBadge({ group }: { group: ExtraSkill["group"] | "plugins" }) {
  return group === "oculus" ? (
    <Badge variant="secondary" className="text-[11px]">
      {skillSourceLabel(group)}
    </Badge>
  ) : (
    <Badge variant="outline" className="text-[11px] text-muted-foreground">
      {skillSourceLabel(group)}
    </Badge>
  );
}

/** One skill: opens `SkillDialog` through `onOpen`, or, with no folder to
 *  read, sits still and says why. Its switch is `onSwitch`'s; a locked
 *  built-in shows on, disabled, with the reason. An installed skill's line
 *  is where it came from, and `onRemove` puts a trash before its switch that
 *  asks "Remove" or "Keep" in the row's own end. After a check for updates,
 *  `update` adds "Update available" and an Update pill (`onUpdate`), or the
 *  reason a check could not compare it. */
export function SkillRow({
  skill,
  on,
  onSwitch,
  onOpen,
  onRemove,
  update,
  onUpdate,
}: {
  skill: ExtraSkill;
  on: boolean;
  onSwitch: (on: boolean) => void;
  onOpen?: () => void;
  onRemove?: (name: string) => Promise<void>;
  update?: SkillUpdate | null;
  onUpdate?: () => void;
}) {
  const [removing, setRemoving] = useState<"ask" | "busy" | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const remove = () => {
    if (!onRemove) return;
    setRemoving("busy");
    setRemoveError(null);
    onRemove(skill.name).catch((e) => {
      setRemoving("ask");
      setRemoveError(String(e));
    });
  };
  const ignores = on ? null : ignoresHint(skill.ignoresSwitch);
  const hints: ReactNode[] = [];
  if (skill.usedBy) hints.push(<RowHint key="used">{skill.usedBy}</RowHint>);
  const available = update?.status === "available";
  if (available) hints.push(<RowHint key="update">Update available</RowHint>);
  if (ignores) hints.push(<RowHint key="ignores">{ignores}</RowHint>);
  if (!onOpen) {
    const why =
      skill.origin === "account"
        ? "Synced from your Claude account, so there are no files on this computer to show."
        : "Its folder wasn't found, so there are no files to show.";
    hints.unshift(
      <Tooltip key="why">
        <TooltipTrigger asChild>
          <span
            tabIndex={0}
            className="shrink-0 cursor-default rounded-sm text-[11px] text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            · {skill.origin === "account" ? "Claude account" : "No files"}
          </span>
        </TooltipTrigger>
        <TooltipContent>{why}</TooltipContent>
      </Tooltip>,
    );
  }

  const cells = (
    <>
      <div className={cn("min-w-0", onOpen && PASS)}>
        <div className="flex min-w-0 items-center gap-1.5 text-xs">
          <span className={cn("max-w-full shrink-0 truncate", on && onOpen ? "text-foreground" : "text-muted-foreground")}>
            {skill.name}
          </span>
          {hints}
        </div>
        {skill.installed ? (
          <div className="truncate text-[11px] text-muted-foreground tabular-nums">{installedLine(skill.installed)}</div>
        ) : (
          <Summary text={skill.description} />
        )}
        {update && (update.status === "gone" || update.status === "failed") && update.reason && (
          <div className="line-clamp-2 text-[11px] text-muted-foreground">{update.reason}</div>
        )}
        {removeError && (
          <div role="alert" data-selectable className={cn("text-[11px] text-destructive", CATCH)}>
            Couldn’t remove it: {removeError}
          </div>
        )}
      </div>
      <div className={cn(onOpen && PASS)}>
        <SourceBadge group={skill.group} />
      </div>
      {removing ? (
        <div className={cn("col-span-2 flex items-center gap-1.5 justify-self-end", onOpen && "relative")}>
          <Button variant="outline" size="xs" className="text-destructive" disabled={removing === "busy"} onClick={remove}>
            {removing === "busy" && <CircleNotch className="animate-spin" />}
            {removing === "busy" ? "Removing…" : "Remove"}
          </Button>
          <Button
            variant="ghost"
            size="xs"
            disabled={removing === "busy"}
            onClick={() => {
              setRemoving(null);
              setRemoveError(null);
            }}
          >
            Keep
          </Button>
        </div>
      ) : (
        <>
          <div className={cn(onOpen && PASS)}>
            <span className={CATCH}>
              <AgentMarks agents={skill.agents} />
            </span>
          </div>
          <div className={cn("flex items-center gap-1.5 justify-self-end", onOpen && "relative")}>
            {available && onUpdate && (
              <Button variant="outline" size="xs" onClick={onUpdate} aria-label={`Update ${skill.name}`}>
                Update
              </Button>
            )}
            {onRemove && (
              <IconAction label={`Remove ${skill.name}`} onClick={() => setRemoving("ask")}>
                <Trash size={13} />
              </IconAction>
            )}
            <RowSwitch name={skill.name} on={on} onChange={skill.locked ? undefined : onSwitch} reason={skill.locked} />
          </div>
        </>
      )}
    </>
  );

  if (onOpen) {
    return (
      <OpenableRow label={`Open ${skill.name}`} onOpen={onOpen}>
        {cells}
      </OpenableRow>
    );
  }
  return <div className={cn(SKILL_COLS, "py-2")}>{cells}</div>;
}

/** A plugin: one row counting what it brings, opening in place on its
 *  skills (all of them, or those a search matched). Its switch covers its
 *  skills, its servers and its hooks. */
export function PluginRow({
  match,
  open,
  onToggle,
  on,
  onSwitch,
}: {
  match: PluginMatch;
  open: boolean;
  onToggle: () => void;
  on: boolean;
  onSwitch: (on: boolean) => void;
}) {
  const { plugin, skills } = match;
  const openable = skills.length > 0;
  // Two icons swapped, never rotated, so nothing transitions.
  const Caret = open ? CaretDown : CaretRight;
  const ignores = on ? null : ignoresHint(plugin.ignoresSwitch);

  const cells = (
    <>
      <div className={cn("flex min-w-0 items-start gap-1.5", openable && PASS)}>
        {openable ? (
          <Caret size={11} className="mt-[3px] shrink-0 text-muted-foreground" aria-hidden />
        ) : (
          <span className="size-[11px] shrink-0" aria-hidden />
        )}
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5 text-xs">
            <span className={cn("max-w-full shrink-0 truncate", on ? "text-foreground" : "text-muted-foreground")}>
              {plugin.label}
            </span>
            {plugin.hooks && !on && <RowHint>Its hooks stop too</RowHint>}
            {ignores && <RowHint>{ignores}</RowHint>}
          </div>
          <div className="truncate text-[11px] text-muted-foreground">{pluginSummary(plugin)}</div>
        </div>
      </div>
      <div className={cn(openable && PASS)}>
        <SourceBadge group="plugins" />
      </div>
      <div className={cn(openable && PASS)}>
        <span className={CATCH}>
          <AgentMarks agents={plugin.agents} />
        </span>
      </div>
      <div className={cn("justify-self-end", openable && "relative")}>
        <RowSwitch name={plugin.label} on={on} onChange={onSwitch} />
      </div>
    </>
  );

  if (!openable) return <div className={cn(SKILL_COLS, "py-2")}>{cells}</div>;
  return (
    <div>
      <OpenableRow label={`${plugin.label}'s skills`} expanded={open} onOpen={onToggle}>
        {cells}
      </OpenableRow>
      <Fold open={open} className="border-t border-border-subtle bg-surface/30">
        <ul aria-label={`${plugin.label}'s skills`} className="divide-y divide-border-subtle/60">
          {skills.map((s) => (
            <li key={s.name} className={cn(SKILL_COLS, "py-1.5")}>
              <div className="min-w-0 pl-[17px]">
                <div className={cn("truncate text-xs", on ? "text-foreground/90" : "text-muted-foreground")}>
                  {s.name}
                </div>
                <Summary text={s.description} />
              </div>
            </li>
          ))}
        </ul>
      </Fold>
    </div>
  );
}
