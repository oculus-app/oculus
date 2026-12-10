import type { NavigateFunction } from "react-router-dom";
import { chatHref } from "@/lib/harness";
import type { TutorMode } from "@/lib/harness/types";
import { newChatKey, useDraftStore } from "@/stores/chat/draftStore";

/**
 * Opens a new chat holding `prompt`, unsent, in `mode` and scoped to the
 * subject, as Artifacts' "Ask about this" does. The student sends it from
 * the chat, where sources and scope can still change.
 */
export function startChat(
  navigate: NavigateFunction,
  prompt: string,
  mode: TutorMode = "chat",
  subjectId: number | null = null,
): void {
  const drafts = useDraftStore.getState();
  const draft = drafts.openNewChat();
  const key = newChatKey(draft);
  drafts.setDraft(key, prompt);
  drafts.setTutorMode(key, mode);
  navigate(chatHref(null, null, { draft, subject: subjectId ?? undefined }));
}
