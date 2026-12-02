import { useMemo, useState } from "react";
import { ArrowClockwise } from "@phosphor-icons/react";

import {
  agentNotes,
  groupAction,
  ignoresHint,
  isOn,
  serverRuns,
  serverSections,
  serverSetUpIn,
  serversOn,
  setRow,
  setRows,
  type ExtraRow,
  type ExtraServer,
  type Extras,
} from "@/lib/harness/extras";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { GridTable, HeaderLabels } from "@/components/ui/table/GridTable";
import { IconAction, SearchField, TableEmpty } from "@/components/settings/agents/opencode/parts";
import {
  AgentMarks,
  AgentNotes,
  AppliesNote,
  GroupHeader,
  GroupToggle,
  InlineError,
  LastChatBadge,
  OnCount,
  RowHint,
  RowSwitch,
  SERVER_COLS,
  type Switching,
} from "./parts";

/**
 * Every MCP server the installed agents load, grouped by where it is set up:
 * an agent's own config, a plugin, or the student's Claude account. A row says
 * how it runs (a command's name or a host, nothing more) and what the last
 * chat that reported its servers said about it. Each has a switch for Oculus
 * chats, except a plugin's, which follows its plugin's.
 */
export function ServersTab({
  extras,
  loading,
  error,
  onReload,
  switching,
}: {
  extras: Extras;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  switching: Switching;
}) {
  const [query, setQuery] = useState("");
  const total = extras.servers.length;
  const sections = useMemo(() => serverSections(extras.servers, query), [extras.servers, query]);
  const trimmed = query.trim();
  const notes = useMemo(() => agentNotes(extras.agents), [extras.agents]);
  const opencode = extras.agents.some((a) => a.provider === "opencode" && a.installed);
  const { off } = extras;
  const rowOf = (server: ExtraServer): ExtraRow => ({ kind: "server", server });

  const empty =
    total === 0 ? (
      <TableEmpty message="None of your agents has an MCP server set up. Servers you add in Claude Code, Codex, opencode or Antigravity appear here." />
    ) : sections.length === 0 && trimmed ? (
      <TableEmpty message={`No server matches “${trimmed}”.`}>
        <Button variant="outline" size="sm" onClick={() => setQuery("")}>
          Clear search
        </Button>
      </TableEmpty>
    ) : null;

  return (
    <>
      <div className="settings-actions flex min-h-12 shrink-0 items-center gap-3 px-5 py-2">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={total ? `Search ${total} servers` : "Search servers"}
          disabled={total === 0}
        />
        <span className="flex-1" />
        {switching.changed && <AppliesNote opencode={opencode} />}
        {total > 0 && <OnCount on={serversOn(extras)} total={total} />}
        <IconAction label="Refresh" disabled={loading} onClick={onReload}>
          <ArrowClockwise size={13} className={cn(loading && "animate-spin")} />
        </IconAction>
      </div>

      {switching.writeError && <InlineError message={`Couldn’t save that switch: ${switching.writeError}`} />}
      {error && <InlineError message={`Couldn’t refresh: ${error}`} onRetry={onReload} />}

      <div className="min-h-0 flex-1">
        <GridTable
          minWidth={760}
          cols={SERVER_COLS}
          empty={empty}
          header={<HeaderLabels labels={["Server", "Set up in", "Last chat", "Agents", ""]} />}
        >
          {!empty && (
            <>
              {sections.map((section) => {
                const rows = section.servers.map(rowOf);
                const action = groupAction(off, rows);
                return (
                <section key={section.id} aria-label={section.label}>
                  <GroupHeader
                    label={section.label}
                    note={section.note}
                    count={section.servers.length}
                    action={
                      action && (
                        <GroupToggle
                          group={section.label}
                          turn={action}
                          onTurn={() => switching.setOff(setRows(off, rows, action === "on"))}
                        />
                      )
                    }
                  />
                  <div className="divide-y divide-border-subtle border-b border-border-subtle">
                    {section.servers.map((server) => {
                      const on = isOn(off, rowOf(server));
                      const setUpIn = serverSetUpIn(server, extras.plugins);
                      const ignores = on ? null : ignoresHint(server.ignoresSwitch);
                      return (
                        <div key={server.id} className={cn(SERVER_COLS, "py-2")}>
                          <div className="min-w-0">
                            <div className="flex min-w-0 items-center gap-1.5 text-xs">
                              <span className={cn("max-w-full shrink-0 truncate", on ? "text-foreground" : "text-muted-foreground")}>
                                {server.label}
                              </span>
                              {ignores && <RowHint>{ignores}</RowHint>}
                            </div>
                            <div className="truncate text-[11px] text-muted-foreground">{serverRuns(server)}</div>
                          </div>
                          <span className="truncate text-[11px] text-muted-foreground">{setUpIn}</span>
                          <div>
                            <LastChatBadge value={server.lastChat} />
                          </div>
                          <AgentMarks agents={server.agents} />
                          <div className="justify-self-end">
                            {server.group === "plugin" ? (
                              <RowSwitch name={server.label} on={on} reason={`Follows the ${setUpIn}`} />
                            ) : (
                              <RowSwitch
                                name={server.label}
                                on={on}
                                onChange={(next) => switching.setOff(setRow(off, rowOf(server), next))}
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
                );
              })}
              <p
                className={cn(
                  "px-5 text-xs text-muted-foreground",
                  notes.length > 0 ? "pt-3" : "py-3",
                )}
              >
                Add or sign in to a server in the agent that owns it.
              </p>
            </>
          )}
          <AgentNotes notes={notes} />
        </GridTable>
      </div>
    </>
  );
}
