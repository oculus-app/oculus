import { useRef } from "react";
import { DropdownMenu } from "radix-ui";
import { CaretRight, CodeBlock } from "@phosphor-icons/react";

import { LanguageIcon } from "@/components/code/languages/LanguageIcon";
import { markFor, type PickerLanguage } from "@/components/code/languages/languages";
import { useScrollFade } from "@/hooks/ui/useScrollFade";
import { cn } from "@/lib/utils";
import { QUIET_WHILE_CLOSING } from "./closing";
import { languageRows, whyLabel, type LanguageWhy } from "./defaultLanguage";
import { CONTENT, ICON, ITEM } from "./styles";

/** The + menu's Code block row and its submenu of languages, each its mark
 *  and name, the default first with a muted word saying why. */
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
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={ITEM} disabled={disabled} {...QUIET_WHILE_CLOSING}>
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
          className={cn(CONTENT, "w-56 overflow-hidden p-0")}
        >
          <LanguageList language={language} why={why} onPick={onPick} />
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}

/** The one scroller: as tall as the room beside the menu allows, 20rem at most. */
function LanguageList({ language, why, onPick }: { language: string; why: LanguageWhy; onPick: (tag: string) => void }) {
  const list = useRef<HTMLDivElement>(null);
  useScrollFade(list);
  const { first, rest } = languageRows(language);
  return (
    <div
      ref={list}
      className="max-h-[min(20rem,calc(var(--radix-dropdown-menu-content-available-height)-2px))] overflow-y-auto p-1"
    >
      <LanguageRow lang={first} hint={whyLabel(why)} onPick={onPick} />
      <DropdownMenu.Separator className="mx-1 my-1 h-px bg-border-subtle" />
      {rest.map((lang) => (
        <LanguageRow key={lang.tag} lang={lang} onPick={onPick} />
      ))}
    </div>
  );
}

function LanguageRow({ lang, hint, onPick }: { lang: PickerLanguage; hint?: string; onPick: (tag: string) => void }) {
  return (
    <DropdownMenu.Item
      className={ITEM}
      textValue={lang.label}
      data-language={lang.tag}
      onSelect={() => onPick(lang.tag)}
      {...QUIET_WHILE_CLOSING}
    >
      <span className={ICON}>
        <LanguageIcon mark={markFor(lang.label) ?? markFor(lang.tag)} className="size-3.5" />
      </span>
      <span className="min-w-0 flex-1 truncate">{lang.label}</span>
      {hint && <span className="shrink-0 text-[11px] text-muted-foreground">{hint}</span>}
    </DropdownMenu.Item>
  );
}
