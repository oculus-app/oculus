import { useState, type PointerEvent } from "react";
import { DropdownMenu } from "radix-ui";
import { CaretRight, CodeBlock } from "@phosphor-icons/react";

import { LanguageList } from "@/components/code/languages/LanguageList";
import { entryFor } from "@/components/code/languages/order";
import { cn } from "@/lib/utils";
import { QUIET_WHILE_CLOSING } from "./closing";
import { whyLabel, type LanguageWhy } from "./defaultLanguage";
import { CONTENT, ICON, ITEM } from "./styles";

/**
 * The + menu's Code block row and its submenu: `LanguageList`, the header
 * picker's list, its field taking focus as the submenu opens (by pointer,
 * ArrowRight or Enter) and the default first with a muted word saying why.
 * The rows are the list's own, not Radix items, so the field keeps the keys;
 * a pick goes to `onPick`, which closes the menu.
 */
export function CodeBlockMenu({
  language,
  why,
  disabled,
  onPick,
}: {
  /** The default language's fence tag, empty for plain text. */
  language: string;
  why: LanguageWhy;
  disabled: boolean;
  onPick: (tag: string) => void;
}) {
  const [open, setOpen] = useState(false);
  // Each opening mounts a fresh list, whose field takes focus: a submenu
  // reopened while it eases shut is the same element, and Radix would focus
  // the submenu itself.
  const [opened, setOpened] = useState(0);
  return (
    <DropdownMenu.Sub
      open={open}
      onOpenChange={(next) => {
        if (next) setOpened((n) => n + 1);
        setOpen(next);
      }}
    >
      <DropdownMenu.SubTrigger
        className={ITEM}
        disabled={disabled}
        {...QUIET_WHILE_CLOSING}
        onPointerMove={(e: PointerEvent) => {
          QUIET_WHILE_CLOSING.onPointerMove(e);
          // Radix focuses the row on every move over it, which would take
          // focus from the submenu's field while the pointer rests here.
          if (open) e.preventDefault();
        }}
      >
        <span className={ICON}>
          <CodeBlock size={14} />
        </span>
        <span className="min-w-0 flex-1 truncate">Code block</span>
        <CaretRight size={11} className="shrink-0 text-muted-foreground" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent
          sideOffset={4}
          collisionPadding={12}
          aria-label="Code block language"
          className={cn(CONTENT, "flex max-h-[var(--radix-dropdown-menu-content-available-height)] w-56 flex-col overflow-hidden p-0")}
        >
          <LanguageList key={opened} first={entryFor(language)} hint={whyLabel(why)} onPick={onPick} />
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}
