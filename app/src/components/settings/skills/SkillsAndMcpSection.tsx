import { useEffect } from "react";
import { useLocation } from "react-router-dom";

import type { Extras } from "@/lib/harness/extras";
import type { SettingsJump } from "@/lib/search/settings";
import { useStoredState } from "@/hooks/ui/useStoredState";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { SkeletonRows } from "@/components/ui/layout/PageParts";
import { ViewTabs } from "@/components/ui/table/ViewTabs";
import { ServersTab } from "./ServersTab";
import { SkillsTab, type SkillScope } from "./SkillsTab";
import { useExtras } from "./useExtras";
import type { Installs, Switching } from "./parts";

type View = "skills" | "mcp";
const VIEW_KEY = "oculus-settings-skills-view";

const VIEWS = [
  { value: "skills", label: "Skills" },
  { value: "mcp", label: "MCP servers" },
] as const satisfies ReadonlyArray<{ value: View; label: string }>;

/** The Settings search sections this page answers (`SETTINGS_ENTRIES`): a
 *  tab, or a Skills group as its pill. The page is full-bleed, so a jump
 *  switches the view instead of scrolling. */
const JUMPS: Record<string, { view: View; scope?: SkillScope }> = {
  Skills: { view: "skills", scope: "all" },
  "Oculus skills": { view: "skills", scope: "oculus" },
  "Personal skills": { view: "skills", scope: "personal" },
  Plugins: { view: "skills", scope: "plugins" },
  "MCP servers": { view: "mcp" },
  "Your servers": { view: "mcp" },
  "From plugins": { view: "mcp" },
  "From your Claude account": { view: "mcp" },
};

/**
 * Settings → Skills and MCP: what each installed agent loads into a chat, as
 * two tables over `harness_extras`, each row with a switch for Oculus chats
 * (`harness_extras_set`). The last answer shows at once on a return visit
 * while a fresh one is read behind it.
 */
export function SkillsAndMcpSection() {
  const { extras, error, loading, reload, setOff, changed, writeError, take, remove } = useExtras();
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
    return stored === "mcp" ? "mcp" : "skills";
  });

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
        <ViewTabs tabs={VIEWS} value={view} onChange={setView} />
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
          initialScope={jump?.scope ?? "all"}
        />
      ) : (
        <ServersTab extras={extras} loading={loading} error={error} onReload={onReload} switching={switching} />
      )}
    </div>
  );
}
