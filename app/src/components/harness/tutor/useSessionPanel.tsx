import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useSendGuard } from "@/components/harness/composer/useSendGuard";
import { useTutorMode } from "@/components/harness/composer/useTutorMode";
import { useThreadInfo } from "@/components/harness/threadInfo/useThreadInfo";
import type { Subject } from "@/lib/db";
import {
  lessonNotes,
  pauseOffer,
  PRACTICE_HERE,
  practiceChatStart,
  sessionMode,
  sessionPlace,
  sessionShows,
  type HarnessItem,
  type HarnessThread,
  type SendOptions,
} from "@/lib/harness";
import { withdrawMessage } from "@/lib/harness/tutorSide";
import { useHarnessStore } from "@/stores/chat/harnessStore";
import { useSourcesStore } from "@/stores/chat/sourcesStore";
import type { TutorActions } from "./context";
import { LessonMapViewer } from "./LessonMap";
import { PanelSources } from "./PanelSources";
import { SessionHeader } from "./SessionHeader";
import { SessionPanel } from "./SessionPanel";
import { useRunTutorMode, useThreadTutor } from "./useThreadTutor";

const NONE: HarnessItem[] = [];

/**
 * The Chat page's tutoring session: Thread info's state, the session chip for
 * the bar above the message box (`header`), what a reply's session buttons do
 * (`actions`, a finished card's withdrawal among them) and the map opened large
 * (`viewer`, outside the chip's popover so its closing keeps it).
 */
export function useSessionPanel({
  thread,
  items,
  subjects,
  draftKey,
  running,
  scroller,
  send,
  sendQueued,
  focusBox,
  startChat,
}: {
  /** The open thread; undefined or null on a new chat. */
  thread: HarnessThread | null | undefined;
  items: HarnessItem[];
  subjects: Subject[];
  draftKey: string;
  running: boolean;
  scroller: RefObject<HTMLElement | null>;
  /** The page's send; resolves to why it was refused. */
  send: (text: string, extra?: SendOptions) => unknown;
  /** A send that waits behind a running turn; resolves to why it was refused. */
  sendQueued: (text: string) => Promise<string | null>;
  focusBox: () => void;
  /** Make a chat with its first message and open it; resolves to why not. */
  startChat: (text: string, options: SendOptions) => Promise<string | null>;
}) {
  const id = thread?.id ?? null;
  // Rows borrowed from the outgoing thread tell no session of this one.
  const own = items[0]?.thread_id === id ? items : NONE;
  const fold = useThreadTutor(id, own);
  const tutorMode = useTutorMode(id, draftKey);
  const chat = tutorMode.mode === "chat";
  const run = fold.sessionRun;
  const asked = useRunTutorMode(chat ? run : null);
  const session = sessionShows(tutorMode.mode, fold.session, run == null ? null : asked) ? fold.session : null;
  // Thread info is its own card, shown as the student left it; the session's
  // details open from its chip (`SessionHeader`).
  const info = useThreadInfo(scroller);
  const [detailsOf, setDetailsOf] = useState<number | null>(null);

  const queued = useHarnessStore((s) => id != null && (s.queued[id]?.length ?? 0) > 0);
  const { out, deliver } = useSendGuard(draftKey, { running, queued, items: own });
  const locked = running || queued || out;
  const [mapOf, setMapOf] = useState<number | null>(null);
  /** The new practice chat asked for from this one. */
  const [newChat, setNewChat] = useState<{ from: number | null; busy: boolean; refused: string | null }>({
    from: null,
    busy: false,
    refused: null,
  });
  const made = newChat.from === id ? newChat : null;

  const { clear } = tutorMode;
  useEffect(() => clear(), [id, clear]);

  // The buttons' value changes only with what they show, so a streaming reply
  // doesn't redraw every card.
  const now = { send, sendQueued, focusBox, deliver, locked, pick: tutorMode.pick, close: info.setPopoverOpen, thread, items: own, fold, startChat };
  const latest = useRef(now);
  latest.current = now;
  const say = useMemo(
    () => (text: string, extra?: SendOptions) => {
      const now = latest.current;
      if (!now.locked) now.deliver(() => now.send(text, extra));
    },
    [],
  );
  const live = session != null;
  const paused = !!pauseOffer(tutorMode.mode, thread?.tutor_paused, fold.session).paused;
  const refused = tutorMode.refused ?? made?.refused ?? null;
  const starting = !!made?.busy;
  const practiceNew = useMemo(
    () => async () => {
      const { thread, items, fold, startChat } = latest.current;
      const lesson = thread && lessonNotes(fold, items, thread.title?.trim() || "Lesson");
      if (!thread || !lesson) return;
      setNewChat({ from: thread.id, busy: true, refused: null });
      const sources = useSourcesStore.getState();
      if (!sources.byThread[thread.id]) await sources.load(thread.id);
      const { text, options } = practiceChatStart(thread, useSourcesStore.getState().byThread[thread.id], lesson);
      const why = await startChat(text, options);
      setNewChat({ from: thread.id, busy: false, refused: why });
    },
    [],
  );
  const actions = useMemo(
    (): TutorActions => ({
      live,
      chat,
      locked,
      paused,
      starting,
      refused,
      start: () => say("Start lesson"),
      change: () => latest.current.focusBox(),
      backToChat: () => latest.current.pick("chat", () => latest.current.close(false)),
      practiceHere: () => latest.current.pick("practice", () => say(PRACTICE_HERE, { liftPause: true })),
      practiceNew: () => void practiceNew(),
      withdraw: (id) => latest.current.sendQueued(withdrawMessage(id)),
    }),
    [live, chat, locked, paused, starting, refused, say, practiceNew],
  );

  // The thread's cards, for the side windows over the pane.
  const cards = { fold, ready: own.length > 0 };
  if (!thread || !session) return { info, actions, cards, header: null, viewer: null };
  const mode = sessionMode(session, tutorMode.mode);
  const code = subjects.find((s) => s.id === thread.subject_id)?.code ?? null;
  const closeDetails = () => setDetailsOf(null);
  // An ended session's summary is its card in the reply, and nowhere else.
  const header = session.stage !== "ended" && (
    <SessionHeader
      mode={mode}
      place={sessionPlace(session, mode, fold.open)}
      locked={locked}
      open={detailsOf === thread.id}
      onOpenChange={(open) => setDetailsOf(open ? thread.id : null)}
      onEnd={() => say("End the session", { liftPause: true })}
      body={
        <SessionPanel
          session={session}
          mode={mode}
          open={fold.open}
          onViewMap={() => {
            closeDetails();
            setMapOf(thread.id);
          }}
          sources={
            <PanelSources threadId={thread.id} draftKey={draftKey} subjectId={thread.subject_id} code={code} onOpened={closeDetails} />
          }
        />
      }
    />
  );
  const viewer = session.map && (
    <LessonMapViewer
      key={thread.id}
      map={session.map}
      open={mapOf === thread.id}
      onOpenChange={(open) => setMapOf(open ? thread.id : null)}
    />
  );
  return { info, actions, cards, header: header || null, viewer };
}
