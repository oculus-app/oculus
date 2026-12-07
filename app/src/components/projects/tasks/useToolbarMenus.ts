import { useState } from "react";

export type ToolbarMenu = "filter" | "display";

/** Which of a list toolbar's menus is open, held by the page so a key on the
 *  list (`F`, `⇧V`) can open one with `open`. */
export function useToolbarMenus() {
  const [shown, setShown] = useState<ToolbarMenu | null>(null);
  const menu = (name: ToolbarMenu) => ({
    open: shown === name,
    onOpenChange: (on: boolean) => setShown((was) => (on ? name : was === name ? null : was)),
  });
  return { filter: menu("filter"), display: menu("display"), open: setShown };
}
