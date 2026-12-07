import { useEffect, useRef } from "react";
import { usePaneTab, useTabId } from "@/components/tabs/TabContext";
import type { DockPage } from "@/lib/planning/dockContext";
import { useDockStore } from "@/stores/planning/dockStore";

/**
 * Publishes the current Tasks-section page to the chat dock for this main pane.
 * Pages in the side panel do nothing; cleanup only clears the page this hook
 * last wrote so a route or tab swap never wipes the incoming view's context.
 */
export function useDockPage(page: DockPage | null): void {
  const pane = useTabId();
  const { side } = usePaneTab();
  const own = useRef<DockPage | null>(null);

  useEffect(() => {
    if (side !== "main") return;
    if (page) {
      own.current = page;
      useDockStore.getState().setPage(pane, page);
    } else if (own.current && useDockStore.getState().page[pane] === own.current) {
      // The page has nothing to show (a task that is gone): say nothing stale.
      own.current = null;
      useDockStore.getState().setPage(pane, null);
    }
  }, [pane, side, page]);

  useEffect(() => {
    if (side !== "main") return;
    return () => {
      if (own.current && useDockStore.getState().page[pane] === own.current) {
        useDockStore.getState().setPage(pane, null);
      }
    };
  }, [pane, side]);
}
