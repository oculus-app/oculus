import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { openSearchItem, type SearchItem } from "@/lib/search";
import { opensBeside } from "@/lib/search/searchTab";
import { openBeside, openLink } from "@/lib/shell/tabRouters";
import { useTabStore } from "@/stores/shell/tabStore";

/**
 * How the Search tab opens something. A lecture, file or Ed post opens beside
 * the results and Search stays; a subject, page, task or project opens in this
 * pane; `newTab` (⌘↵, ⌘-click) opens a tab for either.
 */
export function useOpenItem() {
  const navigate = useNavigate();
  const addTab = useTabStore((s) => s.addTab);
  const path = useCallback(
    (to: string, newTab: boolean) => {
      if (newTab) addTab(to);
      else if (opensBeside(to)) openBeside(to);
      else navigate(to);
    },
    [navigate, addTab],
  );
  const item = useCallback(
    (it: SearchItem, newTab: boolean) =>
      openSearchItem(it, {
        newTab,
        navigate: (to) => path(to, false),
        addTab,
        // A page opens beside the results, or in a tab with ⌘.
        openUrl: (url) => void openLink(url, newTab),
      }),
    [path, addTab],
  );
  return { item, path };
}
