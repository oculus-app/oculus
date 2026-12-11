import type { DataRouter } from "react-router-dom";
import { browseId, browsePath, browser, openExternal, opensLinksInSystem } from "@/lib/browser";
import { ownsPlayback, stopLecturePlayback } from "@/lib/lectures/playback";
import { lecturePageId } from "@/lib/lectures";
import { claimPlayback } from "@/lib/lectures/playbackOwner";
import { confirmLeavingLecture } from "@/stores/shell/leaveLectureStore";
import { cancelRecentTab, recordRecentTab } from "@/stores/shell/recentTabsStore";
import {
  activeTab,
  activePane,
  focusedPane,
  sideFront,
  useTabStore,
} from "@/stores/shell/tabStore";

/**
 * Every pane's memory router, so the shell — sidebar, tab strip, ⌘K — which
 * sits outside all of them, can navigate a pane by id. A router is built when
 * its pane first mounts (`app/src/components/tabs/TabPane.tsx`) and lives
 * until the pane goes (`dropTabRouter`), not just while it is mounted: a side
 * panel item sent to the back keeps its history, and still reports where it
 * goes. Not reactive: what the strip renders from is reported into `tabStore`.
 */

interface Entry {
  router: DataRouter;
  /** The pane it reports as: its key in `routers`, which `swapPanes` changes. */
  pane: number;
  unsubscribe: () => void;
}

/** Keyed by **pane** id: a tab with a side panel has a router per item. */
const routers = new Map<number, Entry>();

/** Panes showing a page that was mounted in another pane, by that pane's id. */
const pageKeys = new Map<number, number>();

/** The pane's router, built by `create` the first time it is asked for. */
export function routerFor(id: number, create: () => DataRouter): DataRouter {
  const known = routers.get(id);
  if (known) return known.router;
  const entry: Entry = { router: create(), pane: id, unsubscribe: () => {} };
  entry.unsubscribe = track(entry);
  routers.set(id, entry);
  return entry.router;
}

/**
 * The identity of the page a pane shows, for a React key: a pane's own id
 * until `swapPanes` moves the page to another pane, which it follows. Ids are
 * never reused, so no two panes share one.
 */
export function pageKey(id: number): number {
  return pageKeys.get(id) ?? id;
}

/**
 * Two panes trade pages: each takes the other's router, with its history, and
 * its `pageKey`, so `TabPane` keeps both pages mounted as they change places.
 * The store's half is `swapSide`.
 */
export function swapPanes(a: number, b: number): void {
  const [ea, eb] = [routers.get(a), routers.get(b)];
  const [ka, kb] = [pageKey(a), pageKey(b)];
  const place = (id: number, entry: Entry | undefined, key: number) => {
    if (entry) routers.set(id, Object.assign(entry, { pane: id }));
    else routers.delete(id);
    pageKeys.set(id, key);
  };
  place(a, eb, kb);
  place(b, ea, ka);
}

/**
 * Reports a router's moves to `tabStore` and the Recent trail. Keeps the
 * pane's history (location keys + cursor), since a memory router has no
 * `window.history` index; that yields `canBack`/`canForward`.
 */
function track(entry: Entry): () => void {
  const { router } = entry;
  const full = (loc: { pathname: string; search: string }) => loc.pathname + loc.search;
  let stack = [{ key: router.state.location.key, path: full(router.state.location) }];
  let at = 0;
  let seen = stack[0].key;
  return router.subscribe((state) => {
    // `subscribe` also fires for navigation state; only a new key is a move.
    const key = state.location.key;
    if (key === seen) return;
    seen = key;
    const path = full(state.location);
    if (state.historyAction === "PUSH") {
      stack = [...stack.slice(0, at + 1), { key, path }];
      at = stack.length - 1;
    } else if (state.historyAction === "POP") {
      const i = stack.findIndex((s) => s.key === key);
      if (i !== -1) at = i;
    } else {
      stack[at] = { key, path };
    }
    useTabStore.getState().setPath(entry.pane, path, {
      canBack: at > 0,
      canForward: at < stack.length - 1,
      backPath: at > 0 ? stack[at - 1].path : null,
    });
    // Keyed by pane id so a page this pane only passed through is dropped.
    recordRecentTab(entry.pane, path);
  });
}

export function hasTabRouter(id: number): boolean {
  return routers.has(id);
}

/** For a pane that is gone for good: a closed tab, a removed side item. */
export function dropTabRouter(id: number): void {
  routers.get(id)?.unsubscribe();
  routers.delete(id);
  pageKeys.delete(id);
  cancelRecentTab(id);
}

export function navigateInTab(
  paneId: number,
  path: string,
  opts?: { state?: unknown; replace?: boolean },
): void {
  routers.get(paneId)?.router.navigate(path, opts);
}

/**
 * Opens `path` beside the page, in the side panel of the tab in front
 * (`pushSide`). What file rows, citations and lecture rows do; a plain `Link`
 * navigates its own pane instead. From inside the side panel it still pushes,
 * so the page there stays put.
 */
export function openBeside(path: string, state?: unknown): void {
  const { tabs, activeId, addTab, pushSide } = useTabStore.getState();
  if (!tabs.some((t) => t.id === activeId)) {
    addTab(path, state);
    return;
  }
  pushSide(activeId, path, state);
}

/**
 * The side panel's expand: its front item and the tab's main page trade
 * places and the panel hides (`swapPanes`, `swapSide`), so the item has the
 * whole tab and the page it replaced waits in the stack's front. Neither page
 * remounts. The item's lecture goes on playing in the main pane
 * (`claimPlayback`); the main page's stops, as a hidden one does. `newTab`
 * (⌘-click) opens the item as a tab of its own and leaves the rest as it is,
 * as does a main pane on a browser page, which holds only that page.
 */
export function expandSide(tabId: number, newTab: boolean): void {
  const { tabs, addTab, removeSide, swapSide } = useTabStore.getState();
  const tab = tabs.find((t) => t.id === tabId);
  const item = tab && sideFront(tab);
  if (!tab || !item) return;
  const lectureId = ownsPlayback(item.id) ? lecturePageId(item.path) : null;
  if (newTab || browseId(tab.path) != null) {
    // Its location state (a file's `locate`) goes too; the router may hold
    // a later one than the item opened on.
    const at = routers.get(item.id)?.router.state.location;
    const paneId = addTab(item.path, at ? at.state : item.entryState);
    if (lectureId) claimPlayback(paneId, paneId, lectureId);
    removeSide(tabId, item.id, { handover: true });
    return;
  }
  if (ownsPlayback(tabId)) stopLecturePlayback();
  if (lectureId) claimPlayback(tabId, tabId, lectureId);
  swapPanes(tabId, item.id);
  swapSide(tabId, item.id);
}

/**
 * How the shell (including `components/subjects/SubjectCrumbs.tsx`) navigates:
 * the focused pane of the tab in front goes to `path`. The side panel stays
 * open.
 *
 * A playing lecture is asked about here, before anything is committed, rather
 * than with a router `useBlocker`: an unanswered blocker drops the navigation
 * with nothing on screen and strands the router.
 */
export function navigateActive(path: string, state?: unknown): void {
  const { tabs, activeId, addTab } = useTabStore.getState();
  const tab = tabs.find((t) => t.id === activeId);
  if (!tab) {
    addTab(path, state);
    return;
  }
  const pane = focusedPane(tab);
  // A browser tab holds only its page, so anywhere else opens a new tab. A
  // side panel item navigates in place: `useBrowserTabs` re-adopts the
  // orphaned page as a tab of its own.
  if (browseId(pane.path) != null && browseId(path) == null && pane.id === tab.id) {
    addTab(path, state);
    return;
  }
  const go = () => navigateInTab(pane.id, path, state === undefined ? undefined : { state });
  // The pane's lecture leaves with the route; a paused one passes straight
  // through.
  if (ownsPlayback(pane.id)) {
    confirmLeavingLecture(() => {
      stopLecturePlayback();
      go();
    });
    return;
  }
  go();
}

/** The strip's history arrows for an app tab (a browser tab's go through
 *  Rust). They act on the focused pane, whose own lecture prompts. */
export function goInActiveTab(delta: 1 | -1): void {
  const pane = activePane();
  if (!pane) return;
  const go = () => routers.get(pane.id)?.router.navigate(delta);
  if (ownsPlayback(pane.id)) {
    confirmLeavingLecture(() => {
      stopLecturePlayback();
      go();
    });
    return;
  }
  go();
}

/** Opens a web page in the side panel's front item when that is focused, or
 *  as a tab of its own. In the side panel the item takes the page's route and
 *  any strip tab the reconcile already made for it is dropped; either order
 *  works. */
export async function openUrlInFocusedPane(url: string): Promise<void> {
  const tab = activeTab();
  const pane = tab && focusedPane(tab);
  let pageId: number;
  try {
    pageId = await browser.open(url);
  } catch (e) {
    console.error(`[oculus] in-app tab failed for ${url}`, e);
    await openExternal(url, true);
    return;
  }
  // The main pane: the tab the reconcile makes is the answer.
  if (!tab || !pane || pane.id === tab.id) return;
  const path = browsePath(pageId);
  navigateInTab(pane.id, path);
  // Claim the page before the lazy route commits, so native snapshots cannot
  // adopt it again while this pane still renders the page it was opened from.
  useTabStore.getState().setPath(pane.id, path, { canBack: true, canForward: false, backPath: pane.path });
  dropStrayTab(pageId, tab.id);
}

/** The strip tab the browser reconcile may already have made for `pageId`
 *  before it was placed elsewhere. `closeTab`, not `browser.close`: only the
 *  stand-in goes, the page lives on where it was placed. */
function dropStrayTab(pageId: number, keep?: number): void {
  const { tabs, activeId, setActive, closeTab } = useTabStore.getState();
  const stray = tabs.find((t) => t.id !== keep && browseId(t.path) === pageId);
  if (!stray) return;
  // An early snapshot may have focused the stand-in. Return to its owner
  // before closing it, rather than selecting an unrelated neighbouring tab.
  if (activeId === stray.id && keep != null && tabs.some((t) => t.id === keep))
    setActive(keep);
  closeTab(stray.id);
}

/**
 * How every web link opens: an in-app page in the side panel beside the page
 * (`openBeside`), or with `newTab` (⌘-click) an in-app tab of its own. The
 * system browser only when Settings → Browser asks for it or the in-app page
 * fails.
 */
export async function openLink(url: string, newTab = false): Promise<void> {
  if (opensLinksInSystem()) return openExternal(url, true);
  const front = useTabStore.getState().activeId;
  let pageId: number;
  try {
    pageId = await browser.open(url);
  } catch (e) {
    console.error(`[oculus] in-app tab failed for ${url}`, e);
    await openExternal(url, true);
    return;
  }
  // A new tab: the one the reconcile makes is the answer.
  if (newTab) return;
  placeBeside(pageId, front);
}

/** Puts a browser page in `tabId`'s side panel. Once that tab has gone, the
 *  strip tab the reconcile makes for the page is the answer. */
function placeBeside(pageId: number, tabId: number): void {
  const { tabs, pushSide } = useTabStore.getState();
  if (!tabs.some((t) => t.id === tabId)) return;
  pushSide(tabId, browsePath(pageId));
  dropStrayTab(pageId, tabId);
}

/** ⇧⌘T for a browser page closed out of `tabId`'s side panel: a new page on
 *  `url`, back beside that tab. */
export async function reopenPageBeside(tabId: number, url: string): Promise<void> {
  try {
    placeBeside(await browser.open(url), tabId);
  } catch (e) {
    console.error(`[oculus] reopening ${url} failed`, e);
  }
}
