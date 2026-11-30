import { useState } from "react";
import { CaretDown } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Subject } from "@/lib/db";
import { displayCode } from "@/lib/format/format";
import { sourceLabel } from "@/lib/harness";
import { cn } from "@/lib/utils";
import { useLayoutSize } from "../settings/useLayoutSize";
import { focusPickedMode } from "../PermissionModeControl";
import { SourcePicker } from "./SourcePicker";
import { SOURCE_ICON } from "./sourceIcons";
import { SourcesList } from "./SourcesList";
import { useChatSources } from "./useChatSources";

/** Below this control-row width the button drops its words. */
const TIGHT_ROW = 520;

/**
 * The chat's study sources: the whole subject, files to read first, or the
 * only files to use (docs/harness.md, "A chat can name its sources"). One
 * popover with two pages, the setting and its list, and the picker that adds
 * to it. The button is brand-tinted while a run would name something, and
 * greyed until a new chat has a subject or General.
 */
export function SourcesControl({
  threadId,
  draftKey,
  subjectId,
  subjects,
  unscoped,
}: {
  threadId: number | null;
  draftKey: string;
  /** null is the general chat: the whole library. */
  subjectId: number | null;
  subjects: Subject[];
  /** A new chat with no subject or General chosen yet. */
  unscoped: boolean;
}) {
  const chat = useChatSources(threadId, draftKey, subjectId);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  /** Back from the picker, whose own focus went with it. */
  const [returned, setReturned] = useState(false);
  const code = subjects.find((s) => s.id === subjectId)?.code;
  const general = subjectId == null;

  const sources = chat.sources;
  // Without a scope there is nothing to have set.
  const setting = (!unscoped && sources?.setting) || "subject";
  const usable = chat.listed.filter((s) => !s.missing).length;
  const label = unscoped || !sources ? "Sources" : sourceLabel(sources, general);
  const tip = unscoped || !sources ? "Sources" : `Sources: ${label}`;
  const TriggerIcon = SOURCE_ICON[setting];

  const [anchor, setAnchor] = useState<HTMLSpanElement | null>(null);
  const row = useLayoutSize(anchor?.parentElement ?? null);
  const tight = row != null && row.width < TIGHT_ROW;

  const toList = () => {
    setAdding(false);
    setReturned(true);
    setQuery("");
  };

  return (
    // The wrapper carries the greyed button's tooltip, which it cannot.
    <span ref={setAnchor} className="inline-flex shrink-0" title={unscoped ? "Choose a subject first" : undefined}>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) chat.refresh();
          else {
            toList();
            setReturned(false);
            chat.clear();
          }
        }}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={unscoped}
                aria-label={tip}
                className={cn(
                  "h-6 shrink-0 gap-1 px-1.5 text-xs font-normal",
                  setting !== "subject" && usable > 0
                    ? "text-brand hover:text-brand"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <TriggerIcon className="size-3.5 shrink-0" aria-hidden />
                {!tight ? (
                  <span className="tabular-nums">{setting === "subject" ? "Sources" : label}</span>
                ) : (
                  setting !== "subject" && <span className="tabular-nums">{sources?.items.length}</span>
                )}
                <CaretDown className="size-2.5 shrink-0" aria-hidden />
              </Button>
            </PopoverTrigger>
          </TooltipTrigger>
          {!unscoped && <TooltipContent>{tip}</TooltipContent>}
        </Tooltip>
        <PopoverContent
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="w-72 max-w-[calc(100vw-16px)] p-0"
          onOpenAutoFocus={focusPickedMode}
          // Escape on the picker clears its search, then goes back.
          onEscapeKeyDown={(e) => {
            if (!adding) return;
            e.preventDefault();
            if (!query) toList();
          }}
        >
          {chat.refused && (
            <div role="alert" className="border-b border-border-subtle px-3 py-2 text-[11px] leading-relaxed text-destructive">
              {chat.refused}
            </div>
          )}
          {adding && sources ? (
            <SourcePicker
              subjectId={subjectId}
              items={sources.items}
              query={query}
              onQuery={setQuery}
              onChange={(items) => chat.change({ ...sources, items })}
              onBack={toList}
            />
          ) : (
            <SourcesList
              sources={sources}
              listed={chat.listed}
              code={code ? displayCode(code) : null}
              onChange={chat.change}
              onAdd={() => setAdding(true)}
              focusAdd={returned}
            />
          )}
        </PopoverContent>
      </Popover>
    </span>
  );
}
