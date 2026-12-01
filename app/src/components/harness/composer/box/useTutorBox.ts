import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { TutorAnswerFlow } from "@/components/harness/composer/useTutorAnswer";
import { useTutorMode } from "@/components/harness/composer/useTutorMode";
import { focusTextBox } from "@/components/harness/composer/editor/focus";
import { useDraftStore } from "@/stores/chat/draftStore";
import { boxLimit, boxShape } from "./boxShape";

/**
 * The message box on the Chat page: which editor it shows (`boxShape`), the
 * language a code block opens with, and its height, capped at half the pane and
 * expandable in every mode. A change of editor keeps focus in the box and
 * takes none. The cap is state only when its number changes, so a box
 * growing a line re-renders nothing (docs/harness.md, "The message box in a
 * tutoring chat").
 */
export function useTutorBox({
  docks,
  asked,
  threadId,
  draftKey,
  tutor,
  paneRef,
  wrapRef,
}: {
  /** The surface docks tutor questions: the Chat page. */
  docks: boolean;
  /** An agent's question has the box. */
  asked: boolean;
  threadId: number | null;
  draftKey: string;
  tutor: TutorAnswerFlow | null;
  /** The pane the box may take half of. */
  paneRef?: RefObject<HTMLElement | null>;
  wrapRef: RefObject<HTMLElement | null>;
}) {
  const { mode } = useTutorMode(threadId, draftKey);
  const shape = boxShape({ docks: docks && !asked, tutoring: mode !== "chat", flow: tutor });
  const stored = useDraftStore((s) => s.codeLanguages[draftKey]);
  const language = tutor?.question.language || stored || "";
  const [expanded, setExpanded] = useState(false);

  // Answer draws a box per part and Ask one plain box, so Ask holds the height
  // Answer last had or the panel above would move under the pointer.
  const answerHeight = useRef<{ key: string; height: number } | null>(null);
  const writingKey = useRef<string | null>(null);
  writingKey.current = shape.writing && tutor ? tutor.question.key : null;
  const asking = !!tutor?.written && tutor.open && !tutor.locked && tutor.tab === "ask";
  const held = answerHeight.current;
  const hold = asking && tutor && held?.key === tutor.question.key ? held.height : null;

  const [region, setRegion] = useState<HTMLDivElement | null>(null);
  const regionRef = useRef<HTMLDivElement | null>(null);
  const attach = useCallback((el: HTMLDivElement | null) => {
    regionRef.current = el;
    setRegion(el);
  }, []);

  const [limit, setLimit] = useState<number | null>(null);
  // A question's Answer tab opened at its height: held even if it never grows.
  const writing = writingKey.current;
  useLayoutEffect(() => {
    if (writing && regionRef.current) answerHeight.current = { key: writing, height: regionRef.current.offsetHeight };
  }, [writing]);

  // Read in the observer, where layout is already clean; the first reading
  // lands before paint. `offsetHeight`, as page zoom scales client rects.
  useLayoutEffect(() => {
    const pane = paneRef?.current;
    const wrap = wrapRef.current;
    if (!shape.sized || !pane || !wrap || !region) {
      setLimit(null);
      return;
    }
    const measure = () => {
      const own = region.offsetHeight;
      if (writingKey.current) answerHeight.current = { key: writingKey.current, height: own };
      setLimit(boxLimit(pane.offsetHeight, wrap.offsetHeight - own));
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const el of [pane, wrap, region]) observer.observe(el);
    return () => observer.disconnect();
  }, [shape.sized, region, paneRef, wrapRef]);

  // Read before the commit swaps the editor out from under the focus.
  const editor = shape.writing ? "answer" : "mentions";
  const last = useRef({ draftKey, editor, swapped: false });
  const refocus = useRef(false);
  if (last.current.draftKey !== draftKey) {
    last.current = { draftKey, editor, swapped: false };
  } else if (last.current.editor !== editor) {
    last.current = { draftKey, editor, swapped: true };
    refocus.current ||= !!regionRef.current?.contains(document.activeElement);
  }
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    focusTextBox(regionRef.current);
  }, [editor]);

  const toggle = useCallback(() => setExpanded((e) => !e), []);

  return {
    ...shape,
    /** The editor replaced another in this draft, so it must not autofocus. */
    swapped: last.current.swapped,
    language,
    /** A block's picked language, which the next block opens with. */
    setLanguage: (next: string) => useDraftStore.getState().setCodeLanguage(draftKey, next),
    expanded,
    toggle,
    /** Null until measured: the box keeps its usual cap. */
    limit,
    /** The least height the Ask box takes, null where nothing needs holding. */
    hold,
    attach,
  };
}
