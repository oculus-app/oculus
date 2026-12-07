import { useState } from "react";

type Menu = "filter" | "display";

/** Which of a list toolbar's menus is open, held by the page so a key on the
 *  list (`F`, `⇧V`) can open one with `open`. */
export function useToolbarMenus() {
  const [shown, setShown] = useState<Menu | null>(null);
  const menu = (name: Menu) => ({
    open: shown === name,
    onOpenChange: (on: boolean) => setShown((was) => (on ? name : was === name ? null : was)),
  });
  return { filter: menu("filter"), display: menu("display"), open: setShown };
}
