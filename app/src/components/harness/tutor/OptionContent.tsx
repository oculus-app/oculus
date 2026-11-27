import { Check, X } from "@phosphor-icons/react";
import { InlineMd } from "@/components/markdown/MdComponents";
import { cn } from "@/lib/utils";

/** How a graded option is marked: the right one, or a wrong pick (`miss` for
 *  a prediction, which never counts). */
export type OptionMark = "right" | "wrong" | "miss";

export const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** One option's insides: its letter, its text and its mark. The box around it
 *  is the caller's. */
export function OptionContent({ index, text, mark }: { index: number; text: string; mark?: OptionMark }) {
  return (
    <>
      <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-surface-raised text-[11px] font-semibold leading-none text-muted-foreground">
        {LETTERS[index]}
      </span>
      <InlineMd text={text} className="min-w-0 flex-1 break-words leading-5" />
      {mark && (
        <span
          role="img"
          aria-label={mark === "right" ? "Correct answer" : "Your pick, not correct"}
          className={cn(
            "mt-[3px] shrink-0",
            mark === "right" ? "text-success" : mark === "miss" ? "text-warning" : "text-destructive",
          )}
        >
          {mark === "right" ? <Check size={14} weight="bold" /> : <X size={14} weight="bold" />}
        </span>
      )}
    </>
  );
}
