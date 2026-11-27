import type { QuestionKind } from "@/lib/harness/tutorCards";

/** A question's kind as the card and the answer panel name it. */
export const QUESTION_KIND: Record<QuestionKind, string> = {
  probe: "Probe",
  prediction: "Prediction",
  check: "Check",
  practice: "Practice",
};
