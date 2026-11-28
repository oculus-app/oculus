import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useProviderModels } from "@/hooks/agents/useProviderModels";
import { providerLabel, type HarnessThread } from "@/lib/harness";
import type { SideQuestion, TutorFold } from "@/lib/harness/tutorCards";
import { clampBox, defaultBox, moved, type Pane } from "@/lib/harness/tutorSide";
import { useSideStore, type SideWin } from "@/stores/chat/sideStore";
import type { TutorSides } from "../context";
import { SideWindow, type SideSurface } from "./SideWindow";

/** A tab's header row and a session's row under it (`PaneToolbar`), which
 *  windows keep under: End session is in the second. */
const HEADER = 48;
const SESSION_ROW = 36;
const headerOf = (session: boolean) => HEADER + (session ? SESSION_ROW : 0);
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
  session = false,
  tutoring,
  running,
  send,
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
  /** The session's row is under the header. */
  session?: boolean;
  tutoring: boolean;
  running: boolean;
  send: SideSurface["send"];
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

  const latest = useRef({ windows, fold, aside, session });
  latest.current = { windows, fold, aside, session };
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
        const pane = measure(el, dockRef.current, latest.current.aside, latest.current.session);
        const pinned = latest.current.windows
          .filter((w) => w.pinned && !w.closing && latest.current.fold.sides.has(w.since))
          .map((w) => clampBox(w.box, pane));
        store.open(id, { since: of.since, question: of.question.id }, defaultBox(pane, pinned));
        void store.load(id);
        // Typing starts at once; a window that returns on its own takes no focus.
        requestAnimationFrame(() =>
          el.querySelector<HTMLElement>(`[data-side="${of.since}"] textarea`)?.focus(),
        );
      },
    };
  }, [id, openKey, paneRef, dockRef]);

  const layer =
    thread && windows.length > 0 ? (
      <SideLayer thread={thread} windows={windows} fold={fold} paneRef={paneRef} dockRef={dockRef} session={session} tutoring={tutoring} running={running} send={send} />
    ) : null;
  return { sides, layer };
}

const measure = (pane: HTMLElement, dock: HTMLElement | null, aside: number, session: boolean): Pane => ({
  width: pane.clientWidth,
  height: pane.clientHeight,
  header: headerOf(session),
  dock: dock?.offsetHeight ?? 0,
  aside,
});

/** The windows over the pane, held inside it as it changes size. */
function SideLayer({
  thread,
  windows,
  fold,
  paneRef,
  session,
  dockRef,
  tutoring,
  running,
  send,
}: {
  session: boolean;
  thread: HarnessThread;
  windows: SideWin[];
  fold: TutorFold;
  paneRef: RefObject<HTMLElement | null>;
  dockRef: RefObject<HTMLElement | null>;
} & Pick<SideSurface, "tutoring" | "running" | "send">) {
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

  const { provider, model } = thread;
  const providers = useMemo(() => [provider], [provider]);
  const { modelsFor } = useProviderModels(providers, { start: false });
  const agent = providerLabel(provider);
  const surface: SideSurface = {
    threadId: thread.id,
    open: fold.open,
    tutoring,
    running,
    agent,
    model: modelsFor(provider).find((m) => m.id === model)?.label ?? model ?? agent,
    send,
  };
  const pane: Pane | null = size?.width ? { ...size, header: headerOf(session), aside: 0 } : null;
  // A pane that shrinks (page zoom up) can lay pinned windows over each other:
  // they are moved apart when the pane changes size, and stay wherever the
  // student drags them between.
  const shape = pane && `${pane.width}x${pane.height}x${pane.dock}`;
  useEffect(() => {
    if (!pane) return;
    const open = windows.filter((w) => w.pinned && !w.closing && fold.sides.has(w.since));
    const store = useSideStore.getState();
    for (const [i, box] of moved(open.map((w) => w.box), pane)) store.place(thread.id, open[i].since, box);
    // Only a change of the pane's size is read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape]);
  // A pane not yet measured (a hidden tab) draws none.
  if (!pane) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
      {windows.map((w) => {
        const of = fold.sides.get(w.since);
        return of && <SideWindow key={`${thread.id}:${w.since}`} surface={surface} win={w} of={of} pane={pane} />;
      })}
    </div>
  );
}
