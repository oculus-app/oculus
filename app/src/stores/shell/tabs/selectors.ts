import { useTabStore } from "../tabStore";
import { focusedPane, type AppTab, type PaneState } from "./panes";

export function activeTab(): AppTab | undefined {
  const { tabs, activeId } = useTabStore.getState();
  return tabs.find((t) => t.id === activeId);
}

/** The focused pane of the tab in front. Every navigation from outside a
 *  router resolves through this. */
export function activePane(): PaneState | undefined {
  const tab = activeTab();
  return tab && focusedPane(tab);
}

/** `activePane`'s id, reactively. `0` is no pane — the id no tab ever has. */
export function useActivePaneId(): number {
  return useTabStore((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeId);
    return tab ? focusedPane(tab).id : 0;
  });
}

/** The focused pane's path — what the sidebar highlights against. */
export function useActivePath(): string {
  return useTabStore((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeId);
    return tab ? focusedPane(tab).path : "";
  });
}

function paneById(tabs: readonly AppTab[], id: number): PaneState | undefined {
  for (const tab of tabs) {
    if (tab.id === id) return tab;
    const item = tab.side?.items.find((i) => i.id === id);
    if (item) return item;
  }
  return undefined;
}

/** Whether pane `paneId` can step back in its own history, and where that lands. */
export function usePaneBack(paneId: number): { canBack: boolean; backPath: string | null } {
  const canBack = useTabStore((s) => paneById(s.tabs, paneId)?.canBack ?? false);
  const backPath = useTabStore((s) => paneById(s.tabs, paneId)?.backPath ?? null);
  return { canBack, backPath };
}
