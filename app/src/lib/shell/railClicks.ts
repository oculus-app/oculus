import { isSearchPath } from "@/lib/search/searchTab";
import { useSearchFocus } from "@/stores/shell/searchTabStore";
import { useTabStore } from "@/stores/shell/tabStore";

/** The second line of every rail button's tooltip. */
export const RAIL_NEW_TAB_HINT = "Right-click: open in new tab";

/**
 * A rail button's right-click: its page in a new tab, straight away and with
 * no menu, leaving the tab that was in front as it was. Cancelling the event
 * keeps WebKit's own menu (Reload, Inspect Element) away. ⌘-click and a
 * middle click do the same through `newTabClicks.ts`.
 */
export function openRailInNewTab(e: { preventDefault(): void }, path: string): void {
  e.preventDefault();
  useTabStore.getState().addTab(path);
  // A new Search tab's field takes focus, as the glass icon's does.
  if (isSearchPath(path)) useSearchFocus.getState().bump();
}
