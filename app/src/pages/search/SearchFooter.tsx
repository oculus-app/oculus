import { KeyHint } from "@/components/search/KeyHint";

export interface Hint {
  keys: string;
  label: string;
  /** Dropped under 480px of pane. */
  optional?: boolean;
}

/** The key hints under the list. */
export function SearchFooter({ hints }: { hints: Hint[] }) {
  return (
    <footer className="flex shrink-0 items-center gap-3.5 overflow-hidden whitespace-nowrap border-t border-border px-4 py-[7px] text-[11px] text-ink-700">
      {hints.map((h) => (
        <span key={h.keys} className={h.optional ? "@max-[480px]/pane:hidden" : undefined}>
          <KeyHint keys={h.keys} label={h.label} />
        </span>
      ))}
    </footer>
  );
}
