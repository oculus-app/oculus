import type { ReactNode, Ref } from "react";
import { CaretDown, CaretRight } from "@phosphor-icons/react";

import {
  ignoresHint,
  pluginSite,
  pluginSummary,
  serverRuns,
  type ExtraPluginSkill,
  type PluginMatch,
} from "@/lib/harness/extras";
import { cn } from "@/lib/utils";
import { Fold } from "@/components/ui/Fold";
import { pluginGlyph } from "./glyphs";
import { useSiteIcon } from "./siteIcons";
import { CATCH, OpenableRow, PASS } from "./OpenableRow";
import {
  AgentMarks,
  GUTTER_CARET,
  LastChatBadge,
  RevealHint,
  RowGlyph,
  RowHint,
  RowSwitch,
  SKILL_COLS,
  ServerGlyph,
  Summary,
} from "./parts";

/** What an opened plugin lists sits under its name, past the glyph column. */
const UNDER_NAME = "pl-[26px]";

function PartHeading({ children }: { children: ReactNode }) {
  return (
    <div className={cn(SKILL_COLS, "pt-2 pb-1")}>
      <span className={cn(UNDER_NAME, "text-[11px] font-medium text-muted-foreground tabular-nums")}>{children}</span>
    </div>
  );
}

/** A plugin's skills as its opened row lists them, on either tab: each a
 *  name and a first sentence under the plugin's name, in the plugin's tone. */
export function PluginSkillList({
  label,
  skills,
  on,
}: {
  label: string;
  skills: readonly ExtraPluginSkill[];
  on: boolean;
}) {
  return (
    <ul aria-label={`${label}'s skills`}>
      {skills.map((s) => (
        <li key={s.name} className={cn(SKILL_COLS, "py-1.5")}>
          <div className={cn("min-w-0", UNDER_NAME)}>
            <div className={cn("truncate text-xs", on ? "text-foreground/90" : "text-muted-foreground")}>{s.name}</div>
            <Summary text={s.description} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * A plugin behind the icon its folder ships, else its site's own icon
 * (`pluginSite`), else its vendor's mark or a puzzle piece (`pluginGlyph`):
 * one row counting what it brings, opening in
 * place, from a caret in the row's left padding, on its skills and its MCP
 * servers (all of them, or those a search matched). Its switch is the one
 * switch for its skills, its servers and its hooks. While `onRevealed` is
 * set the row wears `RevealHint`, and calls it once the tint has faded.
 */
export function PluginRow({
  match,
  open,
  onToggle,
  on,
  onSwitch,
  rowRef,
  onRevealed,
}: {
  match: PluginMatch;
  open: boolean;
  onToggle: () => void;
  on: boolean;
  onSwitch: (on: boolean) => void;
  rowRef?: Ref<HTMLDivElement>;
  onRevealed?: () => void;
}) {
  const { plugin, skills, servers } = match;
  const siteIcon = useSiteIcon(pluginSite(plugin, match.own));
  const openable = skills.length + servers.length > 0;
  // Two icons swapped, never rotated, so nothing transitions.
  const Caret = open ? CaretDown : CaretRight;
  const ignores = on ? null : ignoresHint(plugin.ignoresSwitch);

  const cells = (
    <>
      {onRevealed && <RevealHint onDone={onRevealed} />}
      {openable && <Caret size={10} weight="bold" className={cn(GUTTER_CARET, "top-[11px]")} aria-hidden />}
      <div className={cn("flex min-w-0 items-start gap-2.5", openable && PASS)}>
        <RowGlyph icon={pluginGlyph(plugin.name)} src={plugin.icon ?? siteIcon} on={on} />
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5 text-xs">
            <span className={cn("max-w-full shrink-0 truncate", on ? "font-medium text-foreground" : "text-muted-foreground")}>
              {plugin.label}
            </span>
            {ignores && <RowHint>{ignores}</RowHint>}
          </div>
          <div className="truncate text-[11px] text-muted-foreground">{pluginSummary(plugin)}</div>
        </div>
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

  if (!openable) {
    return (
      <div ref={rowRef} className={cn(SKILL_COLS, "relative py-2")}>
        {cells}
      </div>
    );
  }
  return (
    <div ref={rowRef}>
      <OpenableRow label={`What ${plugin.label} brings`} expanded={open} onOpen={onToggle}>
        {cells}
      </OpenableRow>
      <Fold open={open} className="border-t border-border-subtle bg-surface/30 pb-1.5">
        {skills.length > 0 && (
          <>
            <PartHeading>Skills · {skills.length}</PartHeading>
            <PluginSkillList label={plugin.label} skills={skills} on={on} />
          </>
        )}
        {servers.length > 0 && (
          <>
            <PartHeading>MCP servers · {servers.length}</PartHeading>
            <ul aria-label={`${plugin.label}'s MCP servers`}>
              {servers.map((server) => (
                <li key={server.id} className={cn(SKILL_COLS, "py-1.5")}>
                  <div className={cn("flex min-w-0 items-start gap-2", UNDER_NAME)}>
                    <ServerGlyph server={server} on={on} />
                    <div className="min-w-0">
                      <div className="flex min-w-0 items-center gap-2 text-xs">
                        <span className={cn("truncate", on ? "text-foreground/90" : "text-muted-foreground")}>
                          {server.label}
                        </span>
                        <LastChatBadge value={server.lastChat} />
                      </div>
                      <div className="truncate text-[11px] text-muted-foreground">{serverRuns(server)}</div>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </Fold>
    </div>
  );
}
