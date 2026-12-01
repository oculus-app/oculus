import { useCallback } from "react";
import { useNavigate } from "react-router-dom";

import { getSubjects } from "@/lib/db";
import { displayCode } from "@/lib/format/format";
import { chatHref } from "@/lib/harness";
import type { ChatScope } from "@/lib/harness/scope";
import { hasDraft, newChatKey, useDraftStore } from "@/stores/chat/draftStore";

const SKILL_CHIP = "/oculus-studio ";

/** Opens a new chat in the subject's current (else newest) term, or General,
 *  and returns its draft id. The optional text is an unsent draft; by default
 *  it holds the Studio skill chip. The route opens once the subject is found. */
export function useNewVideoChat() {
  const navigate = useNavigate();
  return useCallback((subject: string | null, text = SKILL_CHIP) => {
    const drafts = useDraftStore.getState();
    const draft = drafts.openNewChat();
    drafts.setDraft(newChatKey(draft), text);
    void (async () => {
      let id: number | undefined;
      if (subject) {
        const matches = (await getSubjects().catch(() => [])).filter((s) => displayCode(s.code) === subject);
        id = (matches.find((s) => s.is_current) ?? matches[0])?.id;
      }
      navigate(chatHref(null, null, { draft, subject: id }));
    })();
    return draft;
  }, [navigate]);
}

/** New video's pick: a new chat in the chosen scope holding the Studio skill chip. */
export function useOpenVideoChat() {
  const navigate = useNavigate();
  return useCallback((scope: ChatScope) => {
    const drafts = useDraftStore.getState();
    const draft = drafts.openNewChat();
    drafts.setDraft(newChatKey(draft), SKILL_CHIP);
    navigate(chatHref(null, null, { draft, subject: scope }));
  }, [navigate]);
}

/** Shows a new chat that is already open. `text` refills its box only when
 *  it holds nothing, so words the student wrote stay. */
export function useShowNewChat() {
  const navigate = useNavigate();
  return useCallback((draft: string, text: string) => {
    const drafts = useDraftStore.getState();
    if (!hasDraft(drafts, newChatKey(draft))) drafts.setDraft(newChatKey(draft), text);
    navigate(chatHref(null, null, { draft }));
  }, [navigate]);
}
