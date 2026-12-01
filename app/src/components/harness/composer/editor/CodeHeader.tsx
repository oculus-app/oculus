import { CaretDown } from "@phosphor-icons/react";
import { LanguageIcon } from "@/components/code/languages/LanguageIcon";
import { LanguagePicker } from "@/components/code/languages/LanguagePicker";
import type { PickerLanguage, ResolvedLanguage } from "@/components/code/languages/languages";

/** A composer code block's header, in place of its opening fence: the
 *  language's mark and name ("· guessed" for an untagged block the guess
 *  names), a button opening the language picker. */
export function CodeHeader({
  lang,
  open,
  first,
  onPick,
  onClosed,
}: {
  lang: ResolvedLanguage;
  /** The picker opens as the header mounts (a block the + menu put in). */
  open: boolean;
  /** The language a new block opens with, listed first in the picker. */
  first: () => PickerLanguage;
  onPick: (tag: string) => void;
  onClosed: () => void;
}) {
  return (
    <LanguagePicker current={lang} defaultOpen={open} first={first} onPick={onPick} onClosed={onClosed}>
      <button
        type="button"
        aria-label={`Code language: ${lang.label}`}
        data-code-language={lang.tag}
        // A press leaves the caret where it is; the click opens the picker.
        onMouseDown={(e) => e.preventDefault()}
        className="inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 font-sans text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <LanguageIcon mark={lang.mark} className="size-3.5" />
        <span className="text-foreground">{lang.label}</span>
        {lang.auto && <span>· guessed</span>}
        <CaretDown size={10} aria-hidden />
      </button>
    </LanguagePicker>
  );
}
