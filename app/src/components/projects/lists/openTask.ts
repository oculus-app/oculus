import { openBeside } from "@/lib/shell/tabRouters";
import { sideFront, useTabStore } from "@/stores/shell/tabStore";

/**
 * The Tasks list's Space and ⌘-Enter. `TasksTable` loads this on first use:
 * the shell's stores reach for `window` as they load, and the table also
 * renders where there is none (server-side tests).
 */

/** Two app paths name the same page, whatever their `?n=` title. */
const samePage = (a: string, b: string) => a.split(/[?#]/)[0] === b.split(/[?#]/)[0];

/** Opens `href` beside the page, or closes it when it is already the side
 *  panel's front item. Returns whether it opened. */
export function toggleBeside(tabId: number, href: string): boolean {
  const { tabs, closeSide } = useTabStore.getState();
  const tab = tabs.find((t) => t.id === tabId);
  const front = tab && !tab.side?.hidden ? sideFront(tab) : null;
  if (front && samePage(front.path, href)) {
    closeSide(tabId, front.id);
    return false;
  }
  openBeside(href);
  return true;
}

export function openInNewTab(href: string): void {
  useTabStore.getState().addTab(href);
}
