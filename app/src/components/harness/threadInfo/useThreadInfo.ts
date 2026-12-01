import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useStoredState } from "@/hooks/ui/useStoredState";
import { threadInfoFloats } from "./layout";

const SHOWN_KEY = "oculus-thread-info-shown";
const readShown = (raw: string | null) => raw === "true";

function withMember(set: ReadonlySet<number>, id: number, member: boolean): ReadonlySet<number> {
  const next = new Set(set);
  if (member) next.add(id);
  else next.delete(id);
  return next;
}

export type InfoTab = "session" | "info";

export interface ThreadInfoState {
  /** The student's choice, remembered; hidden until they show it. A session's
   *  card is shown until they hide it, which is not remembered. */
  shown: boolean;
  /** The pane has room for the floating card (`threadInfoFloats`). */
  floats: boolean;
  /** Drawn floating now: shown, with room. */
  floating: boolean;
  /** The header button's popover, while the pane has no room. */
  popoverOpen: boolean;
  setPopoverOpen: (open: boolean) => void;
  toggle: () => void;
  /** The session card's tab. */
  tab: InfoTab;
  setTab: (tab: InfoTab) => void;
  /** The header chip: shows the session's tab, or hides the card showing it. */
  showSession: () => void;
  /** The chat area the card floats in: the timeline's box under the header. */
  areaRef: (el: HTMLDivElement | null) => void;
  /** The card reports its drawn height here, in either form. */
  onCardHeight: (height: number) => void;
  /** The timeline's scrollbar, which the floating card stays clear of. */
  scrollbar: number;
  /** The pane has been drawn at its measured size: from here on the column
   *  eases when the card comes or goes, rather than on the first frame. */
  settled: boolean;
}

/** `scroller` is the timeline's scroller inside the area, the same element
 *  for a new thread and an open one: its width without its scrollbar is what
 *  the column is centred in. Measured before paint, so an open thread draws
 *  with the card in place. `session` is the thread's id while it has a session
 *  to show: its card then opens by itself, with the session's tab first. */
export function useThreadInfo(scroller: RefObject<HTMLElement | null>, session: number | null = null): ThreadInfoState {
  const [saved, setSaved] = useStoredState(SHOWN_KEY, readShown);
  // The sessions whose card was hidden, and those turned to Thread info.
  const [closed, setClosed] = useState<ReadonlySet<number>>(new Set());
  const [onInfo, setOnInfo] = useState<ReadonlySet<number>>(new Set());
  const shown = session == null ? saved : !closed.has(session);
  const tab: InfoTab = session != null && !onInfo.has(session) ? "session" : "info";
  const setTab = useCallback(
    (next: InfoTab) => {
      if (session != null) setOnInfo((s) => withMember(s, session, next === "info"));
    },
    [session],
  );
  const [area, areaRef] = useState<HTMLDivElement | null>(null);
  // The box lives in a ref and only what it decides is state: a fold eases
  // the pane's width every frame, and the page must not re-render with it.
  const box = useRef({ width: 0, height: 0 });
  const [fit, setFit] = useState({ measured: false, floats: false, scrollbar: 0 });
  const [cardHeight, onCardHeight] = useState(0);
  const cardRef = useRef(cardHeight);
  cardRef.current = cardHeight;
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [settled, setSettled] = useState(false);

  const decide = useCallback((scrollbar?: number) => {
    const { width, height } = box.current;
    const floats = width > 0 && threadInfoFloats(width, height, cardRef.current);
    setFit((f) => {
      const next = { measured: width > 0, floats, scrollbar: scrollbar ?? f.scrollbar };
      return f.measured === next.measured && f.floats === next.floats && f.scrollbar === next.scrollbar ? f : next;
    });
  }, []);

  useLayoutEffect(() => {
    if (!area) return;
    const el = scroller.current;
    const measure = () => {
      // The height down to the pane's foot, not the area's own: the composer
      // under it grows and shrinks, and the card may run beside it, since the
      // composer keeps the same reserve on its right.
      const column = area.parentElement;
      const height = column ? column.clientHeight - area.offsetTop : area.clientHeight;
      box.current = { width: el?.clientWidth ?? area.clientWidth, height };
      decide(el ? el.offsetWidth - el.clientWidth : 0);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(area);
    if (el) ro.observe(el);
    return () => ro.disconnect();
  }, [area, scroller, decide]);
  useLayoutEffect(() => decide(), [cardHeight, decide]);

  const { measured, floats } = fit;
  useEffect(() => {
    if (!measured) return;
    const frame = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(frame);
  }, [measured]);

  // Room came back: the card floats again, and the popover would be a second copy.
  useEffect(() => {
    if (floats) setPopoverOpen(false);
  }, [floats]);

  const setShown = useCallback(
    (next: boolean) => {
      if (session == null) setSaved(next);
      else setClosed((s) => withMember(s, session, !next));
    },
    [session, setSaved],
  );
  const toggle = useCallback(() => {
    if (floats) setShown(!shown);
    else setPopoverOpen((o) => !o);
  }, [floats, shown, setShown]);
  const showSession = useCallback(() => {
    if (floats) setShown(!(shown && tab === "session"));
    else setPopoverOpen((o) => !o);
    setTab("session");
  }, [floats, shown, tab, setShown, setTab]);

  return {
    shown,
    floats,
    floating: shown && floats,
    popoverOpen,
    setPopoverOpen,
    toggle,
    tab,
    setTab,
    showSession,
    areaRef,
    onCardHeight,
    scrollbar: fit.scrollbar,
    settled,
  };
}
