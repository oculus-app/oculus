import type { TutorMode } from "./types";

/** The tutor modes as the composer's control and the new chat's cards offer
 *  them (docs/harness.md, "A chat can stay in tutor mode"). */
export const TUTOR_MODES: { mode: TutorMode; label: string; line: string }[] = [
  { mode: "chat", label: "Chat", line: "Ask anything. Answers come straight away." },
  { mode: "learn", label: "Learn", line: "Probe, plan, teach one step at a time, check each." },
  { mode: "practice", label: "Practice", line: "Problems without the method named. Hints on request." },
];

export const TUTOR_LABEL: Record<TutorMode, string> = { chat: "Chat", learn: "Learn", practice: "Practice" };
