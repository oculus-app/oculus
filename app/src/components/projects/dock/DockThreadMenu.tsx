import { useState } from "react";
import { DropdownMenu } from "radix-ui";
import { CaretDown, NotePencil } from "@phosphor-icons/react";
import { ProviderMark } from "@/components/icons/ProviderMark";
import { fmtAgo, sqliteUtcToMs } from "@/lib/format/format";
import type { HarnessThread } from "@/lib/harness";
import { cn } from "@/lib/utils";
import { useDockStore } from "@/stores/planning/dockStore";

const ITEM =
  "flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12.5px] outline-none data-highlighted:bg-accent";

/**
 * The panel's title, which opens the switcher: New chat, then the threads the
 * dock started, newest first. Opening it drops any that were deleted since.
 * Closing it hands the keyboard to the panel's box (`onClosed`), not back to
 * the title.
 */
export function DockThreadMenu({ title, onClosed }: { title: string; onClosed: () => void }) {
  const threadId = useDockStore((s) => s.threadId);
  const ids = useDockStore((s) => s.threads);
  const [rows, setRows] = useState<HarnessThread[]>([]);

  const load = () =>
    void useDockStore
      .getState()
      .prune()
      .then(setRows)
      .catch(() => setRows([]));
  // In the dock's own order; one the read missed is not listed.
  const listed = ids.flatMap((id) => rows.filter((t) => t.id === id));

  return (
    <DropdownMenu.Root modal={false} onOpenChange={(open) => open && load()}>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="-mx-1 flex max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-left outline-none transition-colors hover:bg-surface-raised focus-visible:ring-[3px] focus-visible:ring-ring/25 data-[state=open]:bg-surface-raised"
        >
          <span className="truncate text-xs font-semibold text-foreground">{title}</span>
          <CaretDown size={11} className="shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="bottom"
          align="start"
          sideOffset={4}
          collisionPadding={12}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            onClosed();
          }}
          className="popup-motion z-50 max-h-80 w-64 overflow-y-auto rounded-xl border border-border-subtle bg-popover p-1 text-popover-foreground shadow-lg outline-none"
        >
          <DropdownMenu.Item onSelect={() => useDockStore.getState().setThread(null)} className={ITEM}>
            <span className="flex size-4 items-center justify-center text-muted-foreground">
              <NotePencil size={14} />
            </span>
            <span className="flex-1">New chat</span>
          </DropdownMenu.Item>
          {listed.length > 0 && <DropdownMenu.Separator className="my-1 h-px bg-border-subtle" />}
          {listed.map((t) => (
            <DropdownMenu.Item
              key={t.id}
              onSelect={() => useDockStore.getState().setThread(t.id)}
              className={cn(ITEM, t.id === threadId && "bg-accent")}
            >
              <ProviderMark provider={t.provider} className="size-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{t.title || "Untitled"}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                {fmtAgo(sqliteUtcToMs(t.updated_at))}
              </span>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
