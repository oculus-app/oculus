import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { TutorAnswerFlow } from "@/components/harness/composer/useTutorAnswer";
import { useTutorMode } from "@/components/harness/composer/useTutorMode";
import { focusTextBox } from "@/components/harness/mentions/dom";
import { useLayoutSize } from "@/components/harness/composer/settings/useLayoutSize";
import { readCode } from "@/lib/harness/codeDraft";
import { useDraftStore } from "@/stores/chat/draftStore";
import { boxLimit, boxShape } from "./boxShape";

/**
 * The message box of a tutoring chat on the Chat page: which editor it shows
 * (`boxShape`), the language code opens with, and its height, capped at half
 * the pane. A change of editor keeps focus in the box and takes none.
 */
export function useTutorBox({
  docks,
  asked,
  threadId,
  draftKey,
  text,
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
  text: string;
  tutor: TutorAnswerFlow | null;
  /** The pane the box may take half of. */
  paneRef?: RefObject<HTMLElement | null>;
  wrapRef: RefObject<HTMLElement | null>;
}) {
  const { mode } = useTutorMode(threadId, draftKey);
  const shape = boxShape({ docks: docks && !asked, tutoring: mode !== "chat", flow: tutor, draft: text });
  const stored = useDraftStore((s) => s.codeLanguages[draftKey]);
  const language = tutor?.question.language || stored || "";
  const [expanded, setExpanded] = useState(false);

  const [pane, setPane] = useState<HTMLElement | null>(null);
  const [wrap, setWrap] = useState<HTMLElement | null>(null);
  const [region, setRegion] = useState<HTMLDivElement | null>(null);
  // Refs attach after this renders, so they are read in an effect.
  useLayoutEffect(() => {
    setPane(shape.rich ? (paneRef?.current ?? null) : null);
    setWrap(shape.rich ? wrapRef.current : null);
  });
  const paneSize = useLayoutSize(pane);
  const wrapSize = useLayoutSize(wrap);
  const regionSize = useLayoutSize(shape.rich ? region : null);
  const limit =
    paneSize && wrapSize && regionSize ? boxLimit(paneSize.height, wrapSize.height - regionSize.height) : null;

  // Answer draws a box per part and Ask one plain box, so Ask holds the height
  // Answer last had or the panel above would move under the pointer.
  const answerHeight = useRef<{ key: string; height: number } | null>(null);
  if (shape.writing && tutor && regionSize) answerHeight.current = { key: tutor.question.key, height: regionSize.height };
  const asking = !!tutor?.written && tutor.open && !tutor.locked && tutor.tab === "ask";
  const held = answerHeight.current;
  const hold = asking && tutor && held?.key === tutor.question.key ? held.height : null;

  const regionRef = useRef<HTMLDivElement | null>(null);
  const attach = useCallback((el: HTMLDivElement | null) => {
    regionRef.current = el;
    setRegion(el);
  }, []);
  // Read before the commit swaps the editor out from under the focus.
  const editor = shape.writing ? "answer" : shape.code ? "code" : "mentions";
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

  return {
    ...shape,
    /** The editor replaced another in this draft, so it must not autofocus. */
    swapped: last.current.swapped,
    language,
    setLanguage: (next: string) => useDraftStore.getState().setCodeLanguage(draftKey, next),
    /** Code, whichever editor holds it. */
    codeNow: shape.writing ? !!readCode(tutor?.drafts[0] ?? "") : !!shape.code,
    expanded,
    toggle: () => setExpanded((e) => !e),
    /** Null until measured: the box keeps its usual cap. */
    limit,
    /** The least height the Ask box takes, null where nothing needs holding. */
    hold,
    attach,
    focus: () => focusTextBox(regionRef.current),
  };
}
