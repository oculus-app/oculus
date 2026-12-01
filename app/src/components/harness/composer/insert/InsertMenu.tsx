import { useRef, useState, type ReactNode } from "react";
import { DropdownMenu } from "radix-ui";
import { Paperclip, Plus, Sigma } from "@phosphor-icons/react";

import type { MentionInputHandle } from "@/components/harness/mentions/types";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ATTACHABLE_ACCEPT } from "@/lib/harness/attachments";
import { cn } from "@/lib/utils";
import { QUIET_WHILE_CLOSING } from "./closing";
import { CodeBlockMenu } from "./CodeBlockMenu";
import type { LanguageWhy } from "./defaultLanguage";
import { CONTENT, ICON, ITEM } from "./styles";
import { useBoxFocus } from "./useBoxFocus";

/**
 * The composer's + button, left of the model picker: a menu that puts a code
 * block (in a language from its submenu) or a `$$` block into the editor on
 * screen (`insertBlock`), or opens a file chooser whose files go into the
 * attach flow, as a paste's do. Not modal, so a pick's focus in the box
 * stays; Escape, or a close by the + itself, hands focus back to the box,
 * the caret where it was.
 */
export function InsertMenu({
  editor,
  canType,
  onFiles,
  language,
  why,
  onLanguage,
  className,
}: {
  /** The editor on screen, read at the pick. */
  editor: () => MentionInputHandle | null;
  /** An editor on screen takes blocks (a choice-only question has none). */
  canType: boolean;
  /** The attach flow; left out while files cannot be attached here. */
  onFiles?: (files: File[]) => void;
  /** The default language's fence tag, the one three backticks open with. */
  language: string;
  why: LanguageWhy;
  /** A picked language, which the next block opens with. */
  onLanguage?: (tag: string) => void;
  className?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const returnFocus = useBoxFocus(trigger);
  /** The menu closed by a press elsewhere, which keeps whatever focus it gave. */
  const pressedOutside = useRef(false);
  const [open, setOpen] = useState(false);

  return (
    <>
      <DropdownMenu.Root
        modal={false}
        open={open}
        onOpenChange={(next) => {
          if (next) pressedOutside.current = false;
          setOpen(next);
        }}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenu.Trigger asChild>
              <Button
                ref={trigger}
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Insert"
                data-insert-menu=""
                className={cn(
                  "h-6 shrink-0 px-1.5 text-muted-foreground hover:text-foreground data-[state=open]:text-foreground",
                  className,
                )}
              >
                <Plus className="size-3.5" aria-hidden />
              </Button>
            </DropdownMenu.Trigger>
          </TooltipTrigger>
          <TooltipContent>Insert code, maths or a file</TooltipContent>
        </Tooltip>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            side="top"
            align="start"
            sideOffset={6}
            collisionPadding={12}
            className={CONTENT}
            onPointerDownOutside={(e) => {
              // The + toggles the menu itself; reopened while the menu eases
              // shut, this layer is still up and would shut it again.
              if (trigger.current?.contains(e.target as Node)) e.preventDefault();
              else pressedOutside.current = true;
            }}
            // A pick has put focus in the box; anything else (Escape, the +)
            // leaves it nowhere, and it goes back to the box.
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              const at = document.activeElement;
              if (!pressedOutside.current && (!at || at === document.body || at.closest('[role="menu"]'))) returnFocus();
            }}
          >
            <CodeBlockMenu
              language={language}
              why={why}
              disabled={!canType}
              // As an item's pick does: the block takes focus, then the menu shuts.
              onPick={(tag) => {
                onLanguage?.(tag);
                editor()?.insertBlock("code", tag);
                setOpen(false);
              }}
            />
            <Item icon={<Sigma size={14} />} disabled={!canType} onSelect={() => editor()?.insertBlock("maths")}>
              Maths block
            </Item>
            <Item icon={<Paperclip size={14} />} disabled={!onFiles} onSelect={() => chooser.current?.click()}>
              Attach file or picture
            </Item>
            {!onFiles && (
              <div className="px-2 pt-0.5 pb-1.5 pl-[34px] text-[11.5px] text-muted-foreground">
                Answer the question to attach a file.
              </div>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {/* Clicked from the menu's pick, which is the press a chooser needs. */}
      <input
        ref={chooser}
        type="file"
        multiple
        accept={ATTACHABLE_ACCEPT}
        className="hidden"
        tabIndex={-1}
        aria-hidden
        data-insert-files=""
        onChange={(e) => {
          const picked = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          if (picked.length) onFiles?.(picked);
        }}
      />
    </>
  );
}

function Item({
  icon,
  disabled,
  onSelect,
  children,
}: {
  icon: ReactNode;
  disabled?: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <DropdownMenu.Item className={ITEM} disabled={disabled} onSelect={onSelect} {...QUIET_WHILE_CLOSING}>
      <span className={ICON}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </DropdownMenu.Item>
  );
}
