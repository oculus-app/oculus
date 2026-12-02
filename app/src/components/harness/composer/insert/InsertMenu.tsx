import { useRef, type ReactNode } from "react";
import { DropdownMenu } from "radix-ui";
import { CodeBlock, Paperclip, Plus, Sigma } from "@phosphor-icons/react";

import type { MentionInputHandle } from "@/components/harness/mentions/types";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ATTACHABLE_ACCEPT } from "@/lib/harness/attachments";
import { cn } from "@/lib/utils";
import { QUIET_WHILE_CLOSING } from "./closing";
import { CONTENT, ICON, ITEM } from "./styles";
import { useBoxFocus } from "./useBoxFocus";

/**
 * The composer's + button, left of the model picker (or at the left of the
 * compact bar, `large`): a menu that puts a code block (in the default
 * language, its header's picker opened on it) or a `$$` block into the editor
 * on screen (`insertBlock`), or opens a file chooser whose files go into the
 * attach flow, as a paste's do. Not modal, so a pick's focus (in the box, or
 * the picker's field) stays; Escape, or a close by the + itself, hands focus
 * back to the box, the caret where it was.
 */
export function InsertMenu({
  editor,
  canType,
  onFiles,
  noFilesNote = "Answer the question to attach a file.",
  language,
  large = false,
  className,
}: {
  /** The editor on screen, read at the pick. */
  editor: () => MentionInputHandle | null;
  /** An editor on screen takes blocks (a choice-only question has none). */
  canType: boolean;
  /** The attach flow; left out while files cannot be attached here. */
  onFiles?: (files: File[]) => void;
  /** Shown under the disabled attach row when `onFiles` is omitted. */
  noFilesNote?: string;
  /** The default language's fence tag, the one three backticks open with. */
  language: string;
  /** The compact bar's 32px round button. */
  large?: boolean;
  className?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const returnFocus = useBoxFocus(trigger);
  /** The menu closed by a press elsewhere, which keeps whatever focus it gave. */
  const pressedOutside = useRef(false);

  return (
    <>
      <DropdownMenu.Root
        modal={false}
        onOpenChange={(open) => {
          if (open) pressedOutside.current = false;
        }}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenu.Trigger asChild>
              <Button
                ref={trigger}
                type="button"
                variant="ghost"
                size={large ? "icon-sm" : "sm"}
                aria-label="Insert"
                data-insert-menu=""
                className={cn(
                  "shrink-0 text-muted-foreground hover:text-foreground data-[state=open]:text-foreground",
                  !large && "h-6 px-1.5",
                  className,
                )}
              >
                <Plus className={large ? undefined : "size-3.5"} aria-hidden />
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
            // A pick has put focus in the box or the picker's field; anything
            // else (Escape, the +) leaves it nowhere, and it goes back to the box.
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              const at = document.activeElement;
              if (!pressedOutside.current && (!at || at === document.body || at.closest('[role="menu"]'))) returnFocus();
            }}
          >
            <Item icon={<CodeBlock size={14} />} disabled={!canType} onSelect={() => editor()?.insertBlock("code", language, true)}>
              Code block
            </Item>
            <Item icon={<Sigma size={14} />} disabled={!canType} onSelect={() => editor()?.insertBlock("maths")}>
              Maths block
            </Item>
            <Item icon={<Paperclip size={14} />} disabled={!onFiles} onSelect={() => chooser.current?.click()}>
              Attach file or picture
            </Item>
            {!onFiles && (
              <div className="px-2 pt-0.5 pb-1.5 pl-[34px] text-[11.5px] text-muted-foreground">
                {noFilesNote}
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
