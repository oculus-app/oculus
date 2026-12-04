import { CaretDown, CaretRight } from "@phosphor-icons/react";

import { pluginSite, pluginSkillsLine, type PluginMatch } from "@/lib/harness/extras";
import { cn } from "@/lib/utils";
import { Fold } from "@/components/ui/Fold";
import { pluginGlyph } from "./glyphs";
import { CATCH, OpenableRow, PASS } from "./OpenableRow";
import { PluginSkillList } from "./PluginRow";
import { AgentMarks, GUTTER_CARET, PluginJump, RowGlyph } from "./parts";
import { useSiteIcon } from "./siteIcons";

/**
 * A plugin on the Skills tab: one row behind the plugin's icon (as
 * `PluginRow` picks it) counting its skills, opening in place on them (all,
 * or those a search matched). The skills follow the plugin's switch, so the
 * row takes the plugin's on or off tone and ends in `PluginJump` where a
 * skill of its own would have its switch.
 */
export function PluginSkillsRow({
  match,
  open,
  onToggle,
  on,
  onPlugin,
}: {
  match: PluginMatch;
  open: boolean;
  onToggle: () => void;
  on: boolean;
  onPlugin: () => void;
}) {
  const { plugin, skills } = match;
  const siteIcon = useSiteIcon(pluginSite(plugin, match.own));
  // Two icons swapped, never rotated, so nothing transitions.
  const Caret = open ? CaretDown : CaretRight;
  return (
    <div>
      <OpenableRow label={`Skills ${plugin.label} brings`} expanded={open} onOpen={onToggle}>
        <Caret size={10} weight="bold" className={cn(GUTTER_CARET, "top-[11px]")} aria-hidden />
        <div className={cn("flex min-w-0 items-start gap-2.5", PASS)}>
          <RowGlyph icon={pluginGlyph(plugin.name)} src={plugin.icon ?? siteIcon} on={on} />
          <div className="min-w-0">
            <div className={cn("truncate text-xs", on ? "font-medium text-foreground" : "text-muted-foreground")}>
              {plugin.label}
            </div>
            <div className="truncate text-[11px] text-muted-foreground tabular-nums">{pluginSkillsLine(match)}</div>
          </div>
        </div>
        <div className={PASS}>
          <span className={CATCH}>
            <AgentMarks agents={plugin.agents} />
          </span>
        </div>
        <div className="relative justify-self-end">
          <PluginJump label={plugin.label} onOpen={onPlugin} />
        </div>
      </OpenableRow>
      <Fold open={open} className="border-t border-border-subtle bg-surface/30 py-1.5">
        <PluginSkillList label={plugin.label} skills={skills} on={on} />
      </Fold>
    </div>
  );
}
