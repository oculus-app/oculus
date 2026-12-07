import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { focusTextBox } from "@/components/harness/composer/editor/focus";
import { usePaneTab, useTabId } from "@/components/tabs/TabContext";
import { useTauriEvent } from "@/hooks/backend/useEvents";
import { useDockStore } from "@/stores/planning/dockStore";
import { activePane } from "@/stores/shell/tabStore";
import { DockPanel } from "./DockPanel";
import { DockPill } from "./DockPill";
import { settleMarks, useSettleOnSend } from "./usePendingChange";

/** The window key that toggles the dock (`shell/menu.rs`). */
const PAGE_CHAT_EVENT = "menu-page-chat";

/**
 * The Tasks section's chat dock, mounted by `TasksLayout` over its page column
 * (a `relative` `@container/dockpane`), so it keeps its thread and box as the
 * pane moves between tasks and projects and never covers the nav or another
 * pane. Only a tab's main pane has one. Closed it is a pill at the corner;
 * open, a floating chat panel. Leaving the section minimises it; a run in
 * progress goes on and its reply is there on return. docs/projects.md,
 * "The chat dock".
 */
export function PageChatDock() {
  const { side } = usePaneTab();
  if (side !== "main") return null;
  return <Dock />;
}

function Dock() {
  const pane = useTabId();
  const open = useDockStore((s) => !!s.open[pane]);
  const layer = useRef<HTMLDivElement>(null);
  // Also as state: a panel mounting with the layer measures it after the ref is set.
  const [layerEl, setLayerEl] = useState<HTMLDivElement | null>(null);
  const setLayer = useCallback((el: HTMLDivElement | null) => {
    layer.current = el;
    setLayerEl(el);
  }, []);
  /** Where the keyboard was when the panel opened, for minimise to return. */
  const returnTo = useRef<HTMLElement | null>(null);
  /** Read by the panel as it mounts: a click or ⌘J opened it, so it takes
   *  the keyboard. Never on a mount of its own (a restored tab). */
  const takeFocus = useRef(false);

  // Leaving the section minimises the dock, and spends its applied marks.
  useEffect(() => () => { useDockStore.getState().setOpen(pane, false); settleMarks(); }, [pane]);
  useSettleOnSend();

  const openDock = useCallback(() => {
    const was = document.activeElement;
    const column = layer.current?.parentElement;
    returnTo.current = was instanceof HTMLElement && column?.contains(was) && !layer.current?.contains(was) ? was : null;
    takeFocus.current = true;
    useDockStore.getState().setOpen(pane, true);
  }, [pane]);

  // The list's single keys answer only while it holds focus: hand it back.
  const minimise = useCallback(() => {
    takeFocus.current = false;
    settleMarks();
    useDockStore.getState().setOpen(pane, false);
    const column = layer.current?.parentElement;
    const back = returnTo.current?.isConnected ? returnTo.current : column?.querySelector<HTMLElement>("[data-dock-return]");
    back?.focus({ preventScroll: true });
  }, [pane]);

  // ⌘J, for the pane in front only: opens the panel, takes the keyboard to
  // an open one, or minimises the one that has it.
  useTauriEvent(PAGE_CHAT_EVENT, () => {
    if (activePane()?.id !== pane) return;
    const panel = layer.current?.querySelector<HTMLElement>('[data-dock="open"]');
    if (!panel) openDock();
    else if (panel.contains(document.activeElement)) minimise();
    else focusTextBox(panel);
  });

  return (
    <div ref={setLayer} className="pointer-events-none absolute inset-0 z-30">
      {open ? <OpenDock layer={layerEl} takeFocus={takeFocus} onMinimise={minimise} /> : <DockPill onOpen={openDock} />}
    </div>
  );
}

function OpenDock({
  layer,
  takeFocus,
  onMinimise,
}: {
  layer: HTMLElement | null;
  takeFocus: RefObject<boolean>;
  onMinimise: () => void;
}) {
  const [autoFocus] = useState(() => takeFocus.current);
  return <DockPanel layer={layer} autoFocus={autoFocus} onMinimise={onMinimise} />;
}
