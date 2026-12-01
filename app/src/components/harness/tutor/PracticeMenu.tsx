import { useState } from "react";
import { CaretDown, ChatCircle, NotePencil, type Icon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { TutorActions } from "./context";

function Choice({ icon: IconC, label, line, onPick }: { icon: Icon; label: string; line: string; onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      className="flex w-full cursor-default items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent"
    >
      <IconC className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-xs text-foreground">{label}</span>
        <span className="text-[11px] leading-relaxed text-muted-foreground">{line}</span>
      </span>
    </button>
  );
}

/** The open menu's rows; the tests draw them alone, as a menu's portal needs a
 *  real page. */
export function PracticeChoices({ onHere, onNew }: { onHere: () => void; onNew: () => void }) {
  return (
    <>
      <Choice icon={ChatCircle} label="In this chat" line="The lesson stays above." onPick={onHere} />
      <Choice icon={NotePencil} label="In a new chat" line="Takes the lesson's notes with it." onPick={onNew} />
    </>
  );
}

/** An ended lesson's "Practice this": in this chat, or in a new one that takes
 *  the lesson's notes. */
export function PracticeMenu({ actions }: { actions: TutorActions }) {
  const [open, setOpen] = useState(false);
  const off = actions.locked || actions.starting;
  const pick = (go: () => void) => () => {
    setOpen(false);
    go();
  };
  return (
    <Popover open={open && !off} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" size="xs" disabled={off}>
          Practice this
          <CaretDown aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={8} className="flex w-64 max-w-[calc(100vw-16px)] flex-col p-1">
        <PracticeChoices onHere={pick(actions.practiceHere)} onNew={pick(actions.practiceNew)} />
      </PopoverContent>
    </Popover>
  );
}
