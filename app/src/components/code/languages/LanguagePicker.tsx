import { useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { LanguageList } from "./LanguageList";
import type { PickerLanguage, ResolvedLanguage } from "./languages";

/**
 * A code block's language picker: `LanguageList` in a popover off the
 * block's header, the current language checked. Escape closes it;
 * `onClosed` runs as it shuts, to give the caller back its focus.
 */
export function LanguagePicker({
  current,
  defaultOpen = false,
  first,
  onPick,
  onClosed,
  children,
}: {
  current: ResolvedLanguage;
  /** Open from the first render, its search field focused. */
  defaultOpen?: boolean;
  /** The language a new block opens with, read as the picker opens. */
  first?: () => PickerLanguage | undefined;
  /** The fence tag to write; empty for plain text. */
  onPick: (tag: string) => void;
  onClosed?: () => void;
  /** The trigger. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) onClosed?.();
      }}
    >
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        collisionPadding={12}
        className="flex max-h-[var(--radix-popover-content-available-height)] w-56 flex-col p-0"
        onCloseAutoFocus={(e) => e.preventDefault()}
        data-language-picker=""
      >
        {open && (
          <LanguageList
            first={first?.()}
            current={current}
            onPick={(tag) => {
              setOpen(false);
              onPick(tag);
              onClosed?.();
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}
