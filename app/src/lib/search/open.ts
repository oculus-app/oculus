import { filePageHref, openFileSmart } from "@/lib/files/openFile";
import type { SearchItem } from "./types";

/** Injected per surface: the subject nav and the Search tab navigate the
 *  pane they are drawn in. */
export interface OpenSearchOptions {
  /** ⌘-click / ⌘↵ — somewhere new, rather than here. */
  newTab: boolean;
  navigate: (path: string) => void;
  addTab: (path: string) => void;
  openUrl: (url: string) => void;
}

export function openSearchItem(item: SearchItem, o: OpenSearchOptions): void {
  switch (item.target.kind) {
    case "file": {
      // Its page, beside the page; ⌘ opens it in a tab.
      const href = o.newTab ? filePageHref(item.target.file) : null;
      if (href) o.addTab(href);
      else openFileSmart(item.target.file);
      return;
    }
    case "url":
      o.openUrl(item.target.url);
      return;
    case "route":
      (o.newTab ? o.addTab : o.navigate)(item.target.path);
      return;
  }
}
