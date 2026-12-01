import { useCallback, useRef, useState } from "react";

import { NewThreadDialog } from "@/components/harness/threads/NewThreadDialog";
import { useOpenVideoChat } from "@/hooks/studio/useNewVideoChat";
import { displayCode } from "@/lib/format/format";
import type { ChatScope } from "@/lib/harness/scope";
import { useHarnessStore } from "@/stores/chat/harnessStore";

/**
 * New video, as Chat's New: Chat's subject picker opens over Studio, and only
 * a pick makes the chat (with the Studio skill chip) and opens it; Escape
 * leaves Studio as it was. `start` takes the Videos grid's course code, whose
 * current (else newest) subject the picker opens on; null opens it unchosen.
 * Render `dialog` once beside the button.
 */
export function useNewVideoPicker() {
  const subjects = useHarnessStore((s) => s.subjects);
  const openChat = useOpenVideoChat();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<ChatScope | null>(null);
  // A pick that lands after another click started still opens one picker.
  const asked = useRef(0);

  const start = useCallback((subject: string | null) => {
    const ask = ++asked.current;
    void (async () => {
      // The picker highlights its choice only as it mounts, so it waits for them.
      await useHarnessStore.getState().loadSubjects().catch(() => {});
      if (ask !== asked.current) return;
      const matches = subject ? useHarnessStore.getState().subjects.filter((s) => displayCode(s.code) === subject) : [];
      setValue((matches.find((s) => s.is_current) ?? matches[0])?.id ?? null);
      setOpen(true);
    })();
  }, []);

  const dialog = (
    <NewThreadDialog
      open={open}
      onOpenChange={setOpen}
      subjects={subjects}
      value={value}
      onPick={(scope) => {
        setOpen(false);
        openChat(scope);
      }}
      // Chat's composer takes focus as it mounts.
      focusAfterPick={() => {}}
    />
  );

  return { start, dialog };
}
