import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { fileHref, openKnown } from "@/lib/files/openFile";
import { lecturePagePath } from "@/lib/lectures/pagePath";
import { navigateActive } from "@/lib/shell/tabRouters";
import { useTabStore } from "@/stores/shell/tabStore";
import { loadDataDir } from "@/hooks/backend/useDataDir";
import type { DriveItem } from "./items";
import { reportDriveProblem } from "./actions";

/** Where an entry's page is, for `data-tab-href` (⌘-click) and a new tab:
 *  a file by the one rule (`fileHref`: its page, or its `/preview` while it
 *  has no row yet). */
export function itemHref(item: DriveItem, folderHref: (rel: string) => string): string | null {
  switch (item.type) {
    case "folder": return folderHref(item.key);
    case "recording": return lecturePagePath({ id: item.entry.lectureId, subject_id: item.entry.subjectId, title: item.entry.title });
    case "file": return fileHref(item.key, item.row ?? null);
  }
}

/** Opens an entry as the app opens it anywhere else: a folder here, a
 *  recording's lecture page, a file beside the page (`openKnown`). */
export function openItem(item: DriveItem, folderHref: (rel: string) => string): void {
  if (item.type === "file") {
    openKnown(item.key, item.row ?? null);
    return;
  }
  const href = itemHref(item, folderHref);
  if (href) navigateActive(href);
}

export function openInNewTab(item: DriveItem, folderHref: (rel: string) => string): void {
  const href = itemHref(item, folderHref);
  if (href) useTabStore.getState().addTab(href);
}

export async function revealItem(item: DriveItem): Promise<void> {
  const dataDir = await loadDataDir();
  if (!dataDir) return;
  await revealItemInDir(`${dataDir}/${item.key}`).catch((e) => reportDriveProblem(String(e)));
}
