import { mostRecentSearchTab, SEARCH_HREF } from "@/lib/search/searchTab";
import { useSearchFocus } from "@/stores/shell/searchTabStore";
import { useTabStore } from "@/stores/shell/tabStore";

/** The rail's glass icon: the most recently opened Search tab comes forward
 *  with its field focused, or a new one opens. */
export function openSearchTab(): void {
  const { tabs, setActive, addTab } = useTabStore.getState();
  const id = mostRecentSearchTab(tabs);
  if (id === undefined) addTab(SEARCH_HREF);
  else setActive(id);
  useSearchFocus.getState().bump();
}
