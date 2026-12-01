/** Pointer handlers for a row of the + menu while the menu eases shut (it
 *  stays mounted for its exit): Radix would focus the row as the pointer
 *  moves on it, or the menu as the pointer leaves, taking focus from the box
 *  a pick just gave it. Preventing the event skips Radix's own handler. */
function quiet(e: { currentTarget: Element; preventDefault(): void }) {
  if (e.currentTarget.closest('[role="menu"][data-state="closed"]')) e.preventDefault();
}

export const QUIET_WHILE_CLOSING = { onPointerMove: quiet, onPointerLeave: quiet };
