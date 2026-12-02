import type { ReactNode } from "react";
import { CaretDown, CaretRight } from "@phosphor-icons/react";

import { firstSentence, pluginSummary, skillSourceLabel, type ExtraSkill, type PluginMatch } from "@/lib/harness/extras";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Fold } from "@/components/ui/Fold";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AgentMarks, SKILL_COLS } from "./parts";

/** A row that is one button; the whole row is the target. */
const ROW_BUTTON =
  "w-full cursor-pointer py-2 text-left outline-none transition-colors hover:bg-surface/60 focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/25";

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
 *  read, sits still and says why. */
export function SkillRow({ skill, onOpen }: { skill: ExtraSkill; onOpen?: () => void }) {
  const cells = (hint: ReactNode) => (
    <>
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5 text-xs">
          <span className={cn("truncate", onOpen ? "text-foreground" : "text-muted-foreground")}>{skill.name}</span>
          {hint}
        </div>
        <Summary text={skill.description} />
      </div>
      <div>
        <SourceBadge group={skill.group} />
      </div>
      <AgentMarks agents={skill.agents} />
    </>
  );

  if (onOpen) {
    return (
      <button type="button" onClick={onOpen} className={cn(SKILL_COLS, ROW_BUTTON)}>
        {cells(null)}
      </button>
    );
  }

  const why =
    skill.origin === "account"
      ? "Synced from your Claude account, so there are no files on this computer to show."
      : "Its folder wasn't found, so there are no files to show.";
  return (
    <div className={cn(SKILL_COLS, "py-2")}>
      {cells(
        <Tooltip>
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
      )}
    </div>
  );
}

/** A plugin: one row counting what it brings, opening in place on its
 *  skills (all of them, or those a search matched). */
export function PluginRow({ match, open, onToggle }: { match: PluginMatch; open: boolean; onToggle: () => void }) {
  const { plugin, skills } = match;
  const openable = skills.length > 0;
  // Two icons swapped, never rotated, so nothing transitions.
  const Caret = open ? CaretDown : CaretRight;

  const cells = (
    <>
      <div className="flex min-w-0 items-start gap-1.5">
        {openable ? (
          <Caret size={11} className="mt-[3px] shrink-0 text-muted-foreground" aria-hidden />
        ) : (
          <span className="size-[11px] shrink-0" aria-hidden />
        )}
        <div className="min-w-0">
          <div className="truncate text-xs text-foreground">{plugin.label}</div>
          <div className="truncate text-[11px] text-muted-foreground">{pluginSummary(plugin)}</div>
        </div>
      </div>
      <div>
        <SourceBadge group="plugins" />
      </div>
      <AgentMarks agents={plugin.agents} />
    </>
  );

  if (!openable) return <div className={cn(SKILL_COLS, "py-2")}>{cells}</div>;
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={onToggle} className={cn(SKILL_COLS, ROW_BUTTON)}>
        {cells}
      </button>
      <Fold open={open} className="border-t border-border-subtle bg-surface/30">
        <ul aria-label={`${plugin.label}'s skills`} className="divide-y divide-border-subtle/60">
          {skills.map((s) => (
            <li key={s.name} className={cn(SKILL_COLS, "py-1.5")}>
              <div className="min-w-0 pl-[17px]">
                <div className="truncate text-xs text-foreground/90">{s.name}</div>
                <Summary text={s.description} />
              </div>
            </li>
          ))}
        </ul>
      </Fold>
    </div>
  );
}
