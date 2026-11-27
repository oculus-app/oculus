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
