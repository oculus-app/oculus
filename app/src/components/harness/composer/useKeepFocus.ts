import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

import { focusTextBox } from "@/components/harness/composer/editor/focus";

/**
 * Keeps the typist in the message box across a re-key. A new lecture chat's box
 * changes `draftKey` when its thread is created and so remounts; with the box
 * gone, focus falls to the page and the next keys reach the player.
 *
 * `arm` is called by a send that left the student in the box (Enter, or the
 * Send button). The new box takes focus when `key` next changes, unless the
 * student has pressed or focused something outside `root` since, so a click on
 * the player is never undone.
 */
export function useKeepFocus(root: RefObject<HTMLElement | null>, key: string): () => void {
  const armed = useRef(false);

  useEffect(() => {
    const leaves = (e: Event) => {
      if (armed.current && !(e.target instanceof Node && root.current?.contains(e.target))) armed.current = false;
    };
    document.addEventListener("pointerdown", leaves, true);
    document.addEventListener("focusin", leaves, true);
    return () => {
      document.removeEventListener("pointerdown", leaves, true);
      document.removeEventListener("focusin", leaves, true);
    };
  }, [root]);

  useLayoutEffect(() => {
    if (!armed.current) return;
    armed.current = false;
    focusTextBox(root.current);
  }, [root, key]);

  return () => {
    armed.current = true;
  };
}
