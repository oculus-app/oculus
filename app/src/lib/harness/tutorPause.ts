/**
 * Pause to ask: what the Chat page offers of it, when an empty box may send,
 * and the messages those sends store. Pure. docs/harness.md, "A lesson can be
 * paused".
 */
import type { SessionMode, TutorSession } from "./tutorSession";
import type { TutorMode } from "./types";

/** A paused chat as saved (`harness_threads.tutor_paused`): `new` until the
 *  agent has taken a message of the student's under it, then `told`. */
export type TutorPause = "new" | "told";

/** What an empty Send stores, since a run cannot be empty. */
export const PAUSE_MESSAGE = "Pause to ask";

export const continueMessage = (mode: SessionMode) => (mode === "practice" ? "Continue practice" : "Continue lesson");

const CONTINUES = [continueMessage("learn"), continueMessage("practice")];

/** Whether a message is a Continue, which lifts the pause however it is sent
 *  again. */
export const isContinueMessage = (text: string) => CONTINUES.includes(text.trim());

/** Whether a message is one a pause button sent, which no box takes back. */
export const isPauseMessage = (text: string) => text.trim() === PAUSE_MESSAGE || isContinueMessage(text);

export interface PauseOffer {
  /** The pause bar shows above the box. */
  shown: boolean;
  /** The pause the chat's controls and panel say it is in. */
  paused: TutorPause | null;
  /** The session ended with the pause still saved, so the next send lifts it. */
  lifts: boolean;
}

/**
 * What a chat offers: the pause while a Learn or Practice session has said it
 * is running, and the way out of a saved one until that session ends.
 */
export function pauseOffer(mode: TutorMode, saved: TutorPause | null | undefined, session: TutorSession | null): PauseOffer {
  const none = { shown: false, paused: null, lifts: false };
  if (mode === "chat") return none;
  // The other mode's session says nothing of this one.
  const own = session && (!session.mode || session.mode === mode) ? session : null;
  if (own?.stage === "ended") return { ...none, lifts: !!saved };
  const paused = saved ?? null;
  return { shown: !!paused || !!own?.stage, paused, lifts: false };
}

/**
 * Whether Send on an empty box asks at once: only until the agent has heard of
 * the pause, on an idle chat with nothing waiting. A picked option makes the
 * press an answer instead.
 */
export function sendsEmpty(i: {
  paused: TutorPause | null;
  /** The box holds no words, attachment or pasted card. */
  empty: boolean;
  /** An option of the docked question is picked. */
  picked: boolean;
  running: boolean;
  /** A message waits its turn. */
  queued: boolean;
  /** A request waits on the student. */
  asked: boolean;
}): boolean {
  return i.paused === "new" && i.empty && !i.picked && !i.running && !i.queued && !i.asked;
}
