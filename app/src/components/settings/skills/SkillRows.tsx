import { useState, type ReactNode } from "react";
import { CircleNotch, Trash } from "@phosphor-icons/react";

import { ignoresHint, installedLine, type ExtraSkill, type SkillUpdate } from "@/lib/harness/extras";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { IconAction } from "@/components/settings/agents/opencode/parts";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { skillGlyph } from "./glyphs";
import { CATCH, OpenableRow, PASS } from "./OpenableRow";
import { AgentMarks, RowGlyph, RowHint, RowSwitch, SKILL_COLS, Summary } from "./parts";

/** One skill behind the icon its folder ships, else `skillGlyph`'s: opens
 *  `SkillDialog` through `onOpen`, or, with no folder to read, sits still
 *  and says why. Its switch is `onSwitch`'s; a locked built-in shows on,
 *  disabled behind a lock, with the reason. An installed skill's line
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
      <div className={cn("flex min-w-0 items-start gap-2.5", onOpen && PASS)}>
        <RowGlyph icon={skillGlyph(skill.name)} src={skill.icon} on={on} />
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5 text-xs">
            <span
              className={cn(
                "max-w-full shrink-0 truncate",
                on && onOpen ? "font-medium text-foreground" : "text-muted-foreground",
              )}
            >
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
