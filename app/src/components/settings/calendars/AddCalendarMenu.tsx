import { useState } from "react";
import { DropdownMenu } from "radix-ui";
import { CaretDown, Plus } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { CONTENT, ICON, ITEM } from "@/components/harness/composer/insert/styles";
import { cn } from "@/lib/utils";
import type { AddCalendarItem } from "./sources";

/** The header's Add calendar button and its menu, one row per offered source;
 *  the caller renders nothing when no item is offered. */
export function AddCalendarMenu({ items, onError }: {
  items: readonly AddCalendarItem[];
  onError: (message: string) => void;
}) {
  const [opened, setOpened] = useState<AddCalendarItem | null>(null);
  const Dialog = opened?.Dialog;
  return (
    <>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <Button variant="outline" size="sm" className="shrink-0 gap-1.5 font-normal">
            <Plus size={13} />
            <span className="@max-[26rem]:sr-only">Add calendar</span>
            <CaretDown size={10} weight="bold" className="text-muted-foreground" />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={6} collisionPadding={12} className={cn(CONTENT, "w-64")}>
            {items.map((item) => (
              <DropdownMenu.Item
                key={item.id}
                className={ITEM}
                onSelect={() => {
                  if (item.Dialog) setOpened(item);
                  else item.onSelect?.().catch((e) => onError(String(e)));
                }}
              >
                <span className={ICON}>
                  <item.icon size={14} weight={item.iconWeight} />
                </span>
                <span className="min-w-0">
                  <span className="block">{item.label}</span>
                  <span className="block text-[11px] text-muted-foreground">{item.hint}</span>
                </span>
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {Dialog && <Dialog open onOpenChange={(open) => !open && setOpened(null)} />}
    </>
  );
}
