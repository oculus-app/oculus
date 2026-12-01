import { withdrawText } from "@/lib/harness/tutorSide";
import { useTutorCards } from "./context";

/** A withdraw message as the student reads it, by the words of its question
 *  rather than its id; undefined for any other message. */
export function useWithdrawText(text: string): string | undefined {
  const { sides } = useTutorCards();
  return withdrawText(text, sides.values()) ?? undefined;
}
