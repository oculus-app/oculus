import { useMemo, useState } from "react";
import { ArrowClockwise } from "@phosphor-icons/react";

import {
  agentNotes,
  serverRuns,
  serverSections,
  serverSetUpIn,
  type Extras,
} from "@/lib/harness/extras";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { GridTable, HeaderLabels } from "@/components/ui/table/GridTable";
import { IconAction, SearchField, TableEmpty } from "@/components/settings/agents/opencode/parts";
import { AgentMarks, AgentNotes, GroupHeader, LastChatBadge, RefreshError, SERVER_COLS } from "./parts";

/**
 * Every MCP server the installed agents load, grouped by where it is set up:
 * an agent's own config, a plugin, or the student's Claude account. A row says
 * how it runs (a command's name or a host, nothing more) and what the last
 * chat that reported its servers said about it.
 */
export function ServersTab({
  extras,
  loading,
  error,
  onReload,
}: {
  extras: Extras;
  loading: boolean;
  error: string | null;
  onReload: () => void;
}) {
  const [query, setQuery] = useState("");
  const total = extras.servers.length;
  const sections = useMemo(() => serverSections(extras.servers, query), [extras.servers, query]);
  const trimmed = query.trim();
  const notes = useMemo(() => agentNotes(extras.agents), [extras.agents]);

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
        {total > 0 && (
          <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
            {total} {total === 1 ? "server" : "servers"}
          </span>
        )}
        <IconAction label="Refresh" disabled={loading} onClick={onReload}>
          <ArrowClockwise size={13} className={cn(loading && "animate-spin")} />
        </IconAction>
      </div>

      {error && <RefreshError error={error} onRetry={onReload} />}

      <div className="min-h-0 flex-1">
        <GridTable
          minWidth={760}
          cols={SERVER_COLS}
          empty={empty}
          header={<HeaderLabels labels={["Server", "Set up in", "Last chat", "Agents"]} />}
        >
          {!empty && (
            <>
              {sections.map((section) => (
                <div key={section.id}>
                  <GroupHeader label={section.label} note={section.note} count={section.servers.length} />
                  <div className="divide-y divide-border-subtle border-b border-border-subtle">
                    {section.servers.map((server) => (
                      <div
                        key={server.id}
                        className={cn(SERVER_COLS, "py-2")}
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs text-foreground">{server.label}</div>
                          <div className="truncate text-[11px] text-muted-foreground">
                            {serverRuns(server)}
                          </div>
                        </div>
                        <span className="truncate text-[11px] text-muted-foreground">
                          {serverSetUpIn(server, extras.plugins)}
                        </span>
                        <div>
                          <LastChatBadge value={server.lastChat} />
                        </div>
                        <AgentMarks agents={server.agents} />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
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
