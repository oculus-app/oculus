import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy } from "@phosphor-icons/react";

import { CodeText, CompactMd } from "@/components/markdown/MdComponents";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Entry } from "@/lib/translate/entries";
import { languageName } from "@/lib/translate/languages";
import { markKeyTerms, plainKeyTerms } from "@/lib/translate/markers";
import { MODES, type Mode } from "@/lib/translate/modes";
import type { Captured } from "@/lib/translate/scope";
import { copyText, cn } from "@/lib/utils";
import { useTranslation } from "./useTranslation";

export interface TranslateTarget extends Captured {
  mode: Exclude<Mode, "original">;
  /** Language codes from Settings → Translation. */
  target: string;
  learning: string;
}

/**
 * The small window a translate item opens, under the selection: a Full, Key
 * terms and Original toggle over the reading, and Copy. Each mode asks the
 * model once and keeps its answer for as long as the window is open; Original
 * is the selected text as it was. A failed call is said in place. Esc or a
 * click outside closes it.
 */
export function TranslateWindow({ selection, onClose }: { selection: TranslateTarget; onClose: () => void }) {
  const { text, kind, target, learning } = selection;
  const [mode, setMode] = useState<Mode>(selection.mode);
  const translation = useTranslation({ text, kind, target: languageName(target), learning: languageName(learning) });
  const { entries, ensure } = translation;
  useEffect(() => {
    if (mode !== "original") ensure(mode);
  }, [mode, ensure]);

  const entry = mode === "original" ? null : entries[mode];
  const shown = mode === "original" ? text : entry?.status === "done" ? plain(mode, entry.text) : null;

  const anchor = useMemo(() => {
    const { left, right, top, bottom } = selection.rect;
    const rect = DOMRect.fromRect({ x: left, y: top, width: right - left, height: bottom - top });
    return { current: { getBoundingClientRect: () => rect } };
  }, [selection.rect]);

  return (
    <Popover open onOpenChange={(open) => !open && onClose()}>
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        side="bottom"
        align="start"
        collisionPadding={12}
        aria-label={kind === "code" ? "Code explanation" : "Translation"}
        onOpenAutoFocus={(e) => e.preventDefault()}
        // The menu that opened this hands focus back to its trigger as it
        // closes; only a press outside, or Esc, closes the window.
        onFocusOutside={(e) => e.preventDefault()}
        className="flex max-h-[min(var(--radix-popover-content-available-height),24rem)] w-[min(26rem,calc(100vw-1.5rem))] flex-col gap-2.5 p-3"
      >
        <div className="flex shrink-0 items-center justify-between gap-2">
          <ToggleGroup
            type="single"
            value={mode}
            onValueChange={(next) => next && setMode(next as Mode)}
            aria-label="Reading"
            className="rounded-full bg-surface p-0.5"
          >
            {MODES.map((m) => (
              <ToggleGroupItem
                key={m.id}
                value={m.id}
                className="h-6 min-w-0 rounded-full px-2.5 text-[12px] font-medium text-muted-foreground hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:shadow-xs"
              >
                {m.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <CopyButton text={shown} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Body mode={mode} kind={kind} source={text} entry={entry} />
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** What Copy takes: the reading without the key-term markers. */
function plain(mode: Mode, text: string): string {
  return mode === "keyTerms" ? plainKeyTerms(text) : text;
}

function Body({
  mode,
  kind,
  source,
  entry,
}: {
  mode: Mode;
  kind: "prose" | "code";
  source: string;
  entry: Entry | null | undefined;
}) {
  if (mode === "original") {
    return kind === "code" ? (
      <CodeText className="text-[12px]">{source}</CodeText>
    ) : (
      <p data-selectable dir="auto" className="whitespace-pre-wrap text-[13px] leading-relaxed text-foreground">
        {source}
      </p>
    );
  }
  if (!entry || entry.status === "loading") {
    return <p className="text-[13px] text-shimmer">{kind === "code" ? "Explaining…" : "Translating…"}</p>;
  }
  if (entry.status === "error") {
    return (
      <div role="alert" data-selectable className="text-[12.5px] leading-snug">
        <p className="text-destructive">{entry.message}</p>
        <p className="mt-1.5 text-muted-foreground">Switch reading and back to try again.</p>
      </div>
    );
  }
  return <CompactMd text={mode === "keyTerms" ? markKeyTerms(entry.text) : entry.text} />;
}

function CopyButton({ text }: { text: string | null }) {
  const [done, setDone] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = () => {
    if (text == null) return;
    void copyText(text).then((ok) => {
      if (!ok) return;
      setDone(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setDone(false), 1200);
    });
  };
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={done ? "Copied" : "Copy"}
          disabled={text == null}
          onClick={copy}
          className={cn(
            "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none transition-[color,background-color]",
            "hover:bg-accent hover:text-foreground focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-40",
          )}
        >
          {done ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </TooltipTrigger>
      <TooltipContent>{done ? "Copied" : "Copy"}</TooltipContent>
    </Tooltip>
  );
}
