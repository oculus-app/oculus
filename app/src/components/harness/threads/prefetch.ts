import { useHarnessStore } from "@/stores/chat/harnessStore";

// Long enough that a pointer crossing the list reads nothing.
const REST_MS = 60;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Reads a hovered row's thread before the press, so a thread opened for the
 *  first time draws at once instead of after its read. */
export function prefetchOnHover(id: number) {
  return {
    onPointerEnter() {
      clearTimeout(timer);
      timer = setTimeout(() => useHarnessStore.getState().prefetch(id), REST_MS);
    },
    onPointerLeave() {
      clearTimeout(timer);
    },
  };
}
