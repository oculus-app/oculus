import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { focusTextBox } from "@/components/harness/composer/editor/focus";
import type { HarnessThread } from "@/lib/harness";
import type { SideQuestion, TutorFold } from "@/lib/harness/tutorCards";
import { cascade, defaultBox, type Pane } from "@/lib/harness/tutorSide";
import { useSideStore, type SideWin } from "@/stores/chat/sideStore";
import type { TutorSides } from "../context";
import { SideWindow, type SideSurface } from "./SideWindow";

/** A tab's header row, which windows keep under. */
const HEADER = 48;
const NONE: SideWin[] = [];

/**
 * The Chat page's side windows: what a card's ? does (`sides`, null where the
 * chat can hold none) and the layer the windows float in, which goes inside
 * the pane. A window whose question leaves the chat while it is on screen,
 * with a rewind, closes and stops what it was waiting for.
 */
export function useSideWindows({
  thread,
  fold,
  ready,
  paneRef,
  dockRef,
  aside,
}: {
  thread: HarnessThread | null | undefined;
  fold: TutorFold;
  /** `fold` is read from this thread's own rows. */
  ready: boolean;
  /** The chat pane, and the message box at its foot. */
  paneRef: RefObject<HTMLElement | null>;
  dockRef: RefObject<HTMLElement | null>;
  /** What floating Thread info takes on the pane's right, or 0. */
  aside: number;
}): { sides: TutorSides | null; layer: ReactNode } {
  const id = thread?.id ?? null;
  const windows = useSideStore((s) => (id == null ? NONE : (s.windows[id] ?? NONE)));
  const asked = fold.sides.size > 0;

  useEffect(() => {
    if (id != null && asked) void useSideStore.getState().load(id);
  }, [id, asked]);

  // The windows whose questions have shown since this chat came on screen.
  // Only those can leave: rows still loading hold no question of a saved one.
  const seen = useRef({ id, since: new Set<string>() });
  useEffect(() => {
    if (seen.current.id !== id) seen.current = { id, since: new Set() };
    if (id == null || !ready) return;
    const shown = seen.current.since;
    for (const { since, question, closing } of windows) {
      if (fold.sides.has(since)) shown.add(since);
      else if (shown.delete(since) && !closing) {
        const store = useSideStore.getState();
        void store.stop({ threadId: id, anchor: Number(since.split(":")[0]), question });
        store.close(id, since);
      }
    }
  }, [id, ready, fold, windows]);

  const latest = useRef({ windows, fold, aside });
  latest.current = { windows, fold, aside };
  const openKey = windows.filter((w) => !w.closing).map((w) => w.since).join(" ");
  const sides = useMemo((): TutorSides | null => {
    if (id == null) return null;
    const open = new Set(openKey ? openKey.split(" ") : []);
    return {
      threadId: id,
      open,
      toggle: (of: SideQuestion) => {
        const store = useSideStore.getState();
        if (open.has(of.since)) return store.close(id, of.since);
        const el = paneRef.current;
        if (!el) return;
        const pane = measure(el, dockRef.current, latest.current.aside);
        const pinned = cascade(
          latest.current.windows.filter((w) => w.pinned && !w.closing && latest.current.fold.sides.has(w.since)),
          pane,
        );
        // A remembered place stacked on a pinned window is stepped off it as it draws (`cascade`).
        const place = store.places[id]?.[of.since] ?? defaultBox(pane, pinned);
        store.open(id, { since: of.since, question: of.question.id }, place);
        void store.load(id);
        // Typing starts at once; a window that returns on its own takes no focus.
        requestAnimationFrame(() => focusTextBox(el.querySelector<HTMLElement>(`[data-side="${of.since}"]`)));
      },
    };
  }, [id, openKey, paneRef, dockRef]);

  const layer =
    thread && windows.length > 0 ? (
      <SideLayer thread={thread} windows={windows} fold={fold} paneRef={paneRef} dockRef={dockRef} />
    ) : null;
  return { sides, layer };
}

const measure = (pane: HTMLElement, dock: HTMLElement | null, aside: number): Pane => ({
  width: pane.clientWidth,
  height: pane.clientHeight,
  header: HEADER,
  dock: dock?.offsetHeight ?? 0,
  aside,
});

/** The windows over the pane, held inside it as it changes size. */
function SideLayer({
  thread,
  windows,
  fold,
  paneRef,
  dockRef,
}: {
  thread: HarnessThread;
  windows: SideWin[];
  fold: TutorFold;
  paneRef: RefObject<HTMLElement | null>;
  dockRef: RefObject<HTMLElement | null>;
}) {
  const [size, setSize] = useState<{ width: number; height: number; dock: number } | null>(null);
  // After the commit: the pane's own ref is attached after a child's layout
  // effects, and this layer may mount along with the pane.
  useEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    // Layout pixels, which page zoom does not scale. The message box is watched
    // too: a window never sits over it, whatever zoom it was saved at.
    const read = () => setSize({ width: el.clientWidth, height: el.clientHeight, dock: dockRef.current?.offsetHeight ?? 0 });
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    if (dockRef.current) watch.observe(dockRef.current);
    return () => watch.disconnect();
  }, [paneRef, dockRef]);

  const surface: SideSurface = { threadId: thread.id, open: fold.open, provider: thread.provider };
  const pane: Pane | null = size?.width ? { ...size, header: HEADER, aside: 0 } : null;
  // A pane not yet measured (a hidden tab) draws none.
  if (!pane) return null;
  const shown = windows.filter((w) => fold.sides.has(w.since));
  const boxes = cascade(shown, pane);
  return (
    <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
      {shown.map((w, i) => (
        <SideWindow
          key={`${thread.id}:${w.since}`}
          surface={surface}
          win={w}
          of={fold.sides.get(w.since)!}
          pane={pane}
          at={boxes[i]}
          others={boxes.filter((_, j) => j !== i && !shown[j].closing)}
        />
      ))}
    </div>
  );
}
