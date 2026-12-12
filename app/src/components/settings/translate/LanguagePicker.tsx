import { useMemo } from "react";
import { CaretUpDown } from "@phosphor-icons/react";

import { Button } from "@/components/ui/button";
import { PropertyMenu } from "@/components/ui/picker/PropertyMenu";
import {
  LANGUAGE_CODES,
  isLanguageCode,
  languageName,
  nativeName,
  type LanguageCode,
} from "@/lib/translate/languages";

/**
 * A language chosen from a searchable list, never a native select: the list
 * is long. Typing matches the English name, the language's own name and its
 * code.
 */
export function LanguagePicker({
  value,
  label,
  placeholder,
  onPick,
}: {
  value: LanguageCode | null;
  /** Names the control for assistive tech. */
  label: string;
  /** Shown while nothing is chosen. */
  placeholder: string;
  onPick: (code: LanguageCode) => void;
}) {
  const items = useMemo(
    () =>
      LANGUAGE_CODES.map((code) => {
        const own = nativeName(code);
        return { id: code, label: languageName(code), hint: own ?? undefined, keywords: [code, ...(own ? [own] : [])] };
      }).sort((a, b) => a.label.localeCompare(b.label)),
    [],
  );
  return (
    <PropertyMenu
      value={value}
      items={items}
      placeholder="Search languages"
      label={label}
      align="end"
      width={280}
      onPick={(id) => {
        if (isLanguageCode(id)) onPick(id);
      }}
      trigger={
        <Button
          variant="outline"
          aria-label={label}
          className="h-7 w-56 justify-between rounded-md px-2.5 text-xs font-normal has-[>svg]:px-2.5"
        >
          <span className={value ? "truncate" : "truncate text-muted-foreground"}>
            {value ? languageName(value) : placeholder}
          </span>
          <CaretUpDown size={12} className="text-muted-foreground" />
        </Button>
      }
    />
  );
}
