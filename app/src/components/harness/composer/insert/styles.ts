/** The + menu's popover, rows and icon column, as the app's other menus draw
 *  them (`NewMenu`, `PageMenu`, `context-menu.tsx`). */
export const CONTENT =
  "popup-motion z-50 min-w-48 rounded-xl border border-border-subtle bg-popover p-1 text-popover-foreground shadow-lg outline-none";

export const ITEM =
  "flex cursor-pointer select-none items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12.5px] outline-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-accent data-[state=open]:bg-accent";

export const ICON = "flex size-4 shrink-0 items-center justify-center text-muted-foreground";
