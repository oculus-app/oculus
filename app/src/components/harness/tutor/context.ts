import { createContext, useContext } from "react";
import { EMPTY_TUTOR_FOLD, type SideQuestion, type TutorFold } from "@/lib/harness/tutorCards";
import type { HarnessItem } from "@/lib/harness/types";

/** The thread's cards, from `Timeline`. */
export const TutorCards = createContext<TutorFold>(EMPTY_TUTOR_FOLD);
export const useTutorCards = () => useContext(TutorCards);

/** What a card that sends needs of the thread it is drawn in, from
 *  `Timeline`; null where nothing can be sent. */
export interface TutorThread {
  id: number;
  items: HarnessItem[];
  running: boolean;
  /** The composer's send on this thread; rejects when refused. */
  send: (text: string) => Promise<void>;
}
export const TutorThreadContext = createContext<TutorThread | null>(null);
export const useTutorThread = () => useContext(TutorThreadContext);

/** Which reply a tutor block is being drawn in: its row, with `streaming`
 *  while it arrives (`row` null where it has none yet). Null outside a chat
 *  reply, where a block is only code. */
export const TutorRow = createContext<{ row: number | null; streaming?: boolean } | null>(null);
export const useTutorRow = () => useContext(TutorRow);

/** What a reply's session buttons do, from a surface that shows the session
 *  (the Chat page). Null elsewhere, where they are not drawn. */
export interface TutorActions {
  /** The chat's session shows, so its plan map takes the buttons. */
  live: boolean;
  /** The chat is in Chat mode. */
  chat: boolean;
  /** A run is going or a message is waiting, so nothing is sent. */
  locked: boolean;
  /** The session is paused, so the lesson cannot be started. */
  paused: boolean;
  /** A new practice chat is being made. */
  starting: boolean;
  /** Why Back to Chat or Practice this was refused. */
  refused: string | null;
  start: () => void;
  change: () => void;
  backToChat: () => void;
  /** Set this chat to Practice and ask for practice on the lesson. */
  practiceHere: () => void;
  /** Start a Practice chat that carries the lesson's notes. */
  practiceNew: () => void;
  /** Tell the tutor the question with this id is wrong, behind a running
   *  turn if there is one; resolves to why the chat refused it. */
  withdraw: (id: string) => Promise<string | null>;
}
export const TutorActionsContext = createContext<TutorActions | null>(null);
export const useTutorActions = () => useContext(TutorActionsContext);

/** Where the open question is answered from its own card: the Chat page,
 *  whose composer keeps the pick. Null elsewhere, where a card is read-only. */
export interface TutorDock {
  /** The composer's draft key, which the pick is kept under. */
  draftKey: string;
  /** Puts the caret in the message box, so Return sends the pick. */
  focusBox: () => void;
}
export const TutorDockContext = createContext<TutorDock | null>(null);
export const useTutorDock = () => useContext(TutorDockContext);

/** What a card's ? does, from a surface that holds side windows (the Chat
 *  page). Null elsewhere, where it is not drawn. */
export interface TutorSides {
  threadId: number;
  /** The `since` of each question whose window is open. */
  open: ReadonlySet<string>;
  /** Open a question's window, or close the one that is open. */
  toggle: (of: SideQuestion) => void;
}
export const TutorSideContext = createContext<TutorSides | null>(null);
export const useTutorSides = () => useContext(TutorSideContext);
