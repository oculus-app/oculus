import type { TutorMode } from "./types";

/** The tutor modes as the composer's control and the new chat's cards offer
 *  them (docs/harness.md, "A chat can stay in tutor mode"). */
export const TUTOR_MODES: { mode: TutorMode; label: string; line: string }[] = [
  { mode: "chat", label: "Chat", line: "Ask anything for direct answers." },
  { mode: "learn", label: "Learn", line: "Step-by-step lessons with quick checks." },
  { mode: "practice", label: "Practice", line: "Solve problems yourself. Hints if stuck." },
];

export const TUTOR_LABEL: Record<TutorMode, string> = { chat: "Chat", learn: "Learn", practice: "Practice" };
