import type { ReactNode } from "react";
import { DropdownMenu } from "radix-ui";
import { DotsThree, LinkSimple, SidebarSimple } from "@phosphor-icons/react";

const ITEM =
  "flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12.5px] outline-none data-highlighted:bg-accent";

function Item({ icon, children, hint, onSelect }: { icon: ReactNode; children: ReactNode; hint?: string; onSelect: () => void }) {
  return (
    <DropdownMenu.Item onSelect={onSelect} className={ITEM}>
      <span className="flex size-4 items-center justify-center text-muted-foreground">{icon}</span>
      <span className="flex-1">{children}</span>
      {hint && <span className="text-[11px] text-muted-foreground tabular-nums">{hint}</span>}
    </DropdownMenu.Item>
  );
}

/** A clip's ⋯ menu, on `RowMenu`'s frame and items: Open lecture (with
 *  where it lands) and Copy link. Not modal, as a hover row's menu is not. */
export function ClipMenu({ at, onOpenLecture, onCopyLink }: { at: string; onOpenLecture: () => void; onCopyLink: () => void }) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label="Clip actions"
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent data-[state=open]:text-foreground"
        >
          <DotsThree size={16} weight="bold" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="bottom"
          align="end"
          sideOffset={4}
          collisionPadding={12}
          className="popup-motion z-50 min-w-52 rounded-xl border border-border-subtle bg-popover p-1 text-popover-foreground shadow-lg outline-none"
        >
          <Item icon={<SidebarSimple size={14} className="scale-x-[-1]" />} hint={at} onSelect={onOpenLecture}>
            Open lecture
          </Item>
          <Item icon={<LinkSimple size={14} />} onSelect={onCopyLink}>
            Copy link
          </Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
