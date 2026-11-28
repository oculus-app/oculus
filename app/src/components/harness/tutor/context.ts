import { createContext, useContext } from "react";
import { EMPTY_TUTOR_FOLD, type TutorFold } from "@/lib/harness/tutorCards";

/** The thread's cards, from `Timeline`. */
export const TutorCards = createContext<TutorFold>(EMPTY_TUTOR_FOLD);
export const useTutorCards = () => useContext(TutorCards);

/** Which reply a tutor block is being drawn in: its row, with `streaming`
 *  while it arrives (`row` null where it has none yet). Null outside a chat
 *  reply, where a block is only code. */
export const TutorRow = createContext<{ row: number | null; streaming?: boolean } | null>(null);
export const useTutorRow = () => useContext(TutorRow);

/** What a reply's session buttons do, from a surface that has a session panel
 *  (the Chat page). Null elsewhere, where they are not drawn. */
export interface TutorActions {
  /** The chat's session shows, so its plan map takes the buttons. */
  live: boolean;
  /** The chat is in Chat mode. */
  chat: boolean;
  /** A run is going or a message is waiting, so nothing is sent. */
  locked: boolean;
  /** Why Back to Chat was refused. */
  refused: string | null;
  start: () => void;
  change: () => void;
  backToChat: () => void;
}
export const TutorActionsContext = createContext<TutorActions | null>(null);
export const useTutorActions = () => useContext(TutorActionsContext);
