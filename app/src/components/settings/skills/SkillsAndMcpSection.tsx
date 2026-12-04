import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

import { siteHosts, type Extras } from "@/lib/harness/extras";
import type { SettingsJump } from "@/lib/search/settings";
import { useStoredState } from "@/hooks/ui/useStoredState";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { SkeletonRows } from "@/components/ui/layout/PageParts";
import { ViewTabs } from "@/components/ui/table/ViewTabs";
import { PluginsTab } from "./PluginsTab";
import { ServersTab } from "./ServersTab";
import { SkillsTab, type SkillScope } from "./SkillsTab";
import { primeSiteIcons } from "./siteIcons";
import { useExtras } from "./useExtras";
import type { Installs, Switching } from "./parts";

type View = "skills" | "mcp" | "plugins";
const VIEW_KEY = "oculus-settings-skills-view";

const VIEWS = [
  { value: "skills", label: "Skills" },
  { value: "mcp", label: "MCP servers" },
  { value: "plugins", label: "Plugins" },
] as const satisfies ReadonlyArray<{ value: View; label: string }>;

function readView(stored: string | null): View {
  return VIEWS.find((v) => v.value === stored)?.value ?? "skills";
}

/** The Settings search sections this page answers (`SETTINGS_ENTRIES`): a
 *  tab, or a Skills group as its pill. The page is full-bleed, so a jump
 *  switches the view instead of scrolling. */
const JUMPS: Record<string, { view: View; scope?: SkillScope }> = {
  Skills: { view: "skills", scope: "all" },
  "Oculus skills": { view: "skills", scope: "oculus" },
  "Personal skills": { view: "skills", scope: "personal" },
  Plugins: { view: "plugins" },
  "MCP servers": { view: "mcp" },
  "Your servers": { view: "mcp" },
  "From your Claude account": { view: "mcp" },
};

/**
 * Settings → Skills and MCP: what each installed agent loads into a chat, as
 * three tables over `harness_extras` (skills, MCP servers, and the plugins
 * that bundle some of both), each row with a switch for Oculus chats
 * (`harness_extras_set`), or, for what a plugin brings, a button to the
 * plugin's own row. The last answer shows at once on a return visit
 * while a fresh one is read behind it.
 */
export function SkillsAndMcpSection() {
  const { extras, error, loading, reload, setOff, changed, writeError, take, remove } = useExtras();
  // The one network call of the page: each remote host's own icon, cached by Rust.
  useEffect(() => {
    if (extras) primeSiteIcons(siteHosts(extras));
  }, [extras]);
  return (
    <SkillsAndMcpView
      extras={extras}
      error={error}
      loading={loading}
      onReload={reload}
      switching={{ setOff, changed, writeError }}
      installs={{ take, remove }}
    />
  );
}

const NO_SWITCHING: Switching = { setOff: () => {}, changed: false, writeError: null };
const NO_INSTALLS: Installs = { take: () => {}, remove: async () => {} };

export function SkillsAndMcpView({
  extras,
  error,
  loading,
  onReload,
  switching = NO_SWITCHING,
  installs = NO_INSTALLS,
  initialView,
}: {
  extras: Extras | null;
  error: string | null;
  loading: boolean;
  onReload: () => void;
  switching?: Switching;
  installs?: Installs;
  initialView?: View;
}) {
  const location = useLocation();
  const section = (location.state as SettingsJump | null)?.section;
  const jump = section ? JUMPS[section] : undefined;

  const [view, setView] = useStoredState<View>(VIEW_KEY, (stored) => {
    if (jump) return jump.view;
    if (initialView) return initialView;
    return readView(stored);
  });
  // The plugin a row on another tab pointed at; each press opens Plugins
  // afresh on it, and picking a tab by hand forgets it.
  const [reveal, setReveal] = useState<{ plugin: string; n: number } | null>(null);
  const openPlugin = (plugin: string) => {
    setReveal((prev) => ({ plugin, n: (prev?.n ?? 0) + 1 }));
    setView("plugins");
  };
  const pickView = (next: View) => {
    setReveal(null);
    setView(next);
  };

  useEffect(() => {
    if (jump) setView(jump.view);
  }, [jump, setView]);

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 px-5 pt-6">
        <h2 className="text-[15px] font-semibold text-foreground">Skills and MCP</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          What your agents load in an Oculus chat, read from their own folders and config.
        </p>
      </div>

      <div className="settings-actions flex shrink-0 items-end border-b border-border-subtle px-5 pt-3">
        <ViewTabs tabs={VIEWS} value={view} onChange={pickView} />
      </div>

      {extras == null ? (
        error && !loading ? (
          <div className="px-5 py-4">
            <Alert variant="destructive">
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                <span data-selectable>Couldn’t read what your agents load: {error}</span>
                <Button variant="outline" size="xs" onClick={onReload}>
                  Try again
                </Button>
              </AlertDescription>
            </Alert>
          </div>
        ) : (
          <div aria-busy className="px-5 py-4">
            <SkeletonRows count={8} rowClassName="h-10" />
          </div>
        )
      ) : view === "skills" ? (
        <SkillsTab
          // A search result naming a group opens the tab afresh on that pill.
          key={jump?.scope ? location.key : "skills"}
          extras={extras}
          loading={loading}
          error={error}
          onReload={onReload}
          switching={switching}
          installs={installs}
          onPlugin={openPlugin}
          initialScope={jump?.scope ?? "all"}
        />
      ) : view === "mcp" ? (
        <ServersTab
          extras={extras}
          loading={loading}
          error={error}
          onReload={onReload}
          switching={switching}
          onPlugin={openPlugin}
        />
      ) : (
        <PluginsTab
          key={reveal?.n ?? 0}
          extras={extras}
          loading={loading}
          error={error}
          onReload={onReload}
          switching={switching}
          reveal={reveal?.plugin}
        />
      )}
    </div>
  );
}
