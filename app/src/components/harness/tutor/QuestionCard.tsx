import { useState, type ReactNode } from "react";
import { CaretRight, LockSimple } from "@phosphor-icons/react";
import { CompactMd } from "@/components/markdown/MdComponents";
import { Fold } from "@/components/ui/Fold";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { isWritten, type CardView, type CardWhy, type Marks, type Verdict } from "@/lib/harness/tutorCards";
import { cn } from "@/lib/utils";
import { CardMore, useCanWithdraw } from "./CardMore";
import { TutorRow } from "./context";
import { OptionContent, type OptionMark } from "./OptionContent";
import { QUESTION_KIND } from "./kinds";
import { AskButton, useHasSide } from "./side/AskButton";
import { useCardPick } from "./useCardPick";
import { sureFill } from "./sure";
import { WrittenAnswer } from "./WrittenAnswer";

type Tone = "good" | "bad" | "caution" | "plain";

const VERDICT: Record<Verdict, { label: string; tone: Tone }> = {
  correct: { label: "Correct", tone: "good" },
  incorrect: { label: "Incorrect", tone: "bad" },
  partly: { label: "Partly correct", tone: "caution" },
  unknown: { label: "Didn't know", tone: "plain" },
  shown: { label: "Shown", tone: "plain" },
  withdrawn: { label: "Withdrawn", tone: "plain" },
};

const CHIP: Record<Tone, string> = {
  good: "bg-success/15 text-success",
  bad: "bg-destructive/10 text-destructive",
  caution: "bg-warning/15 text-warning",
  plain: "bg-surface-raised text-muted-foreground",
};

const OPTION: Record<OptionMark, string> = {
  right: "border-success/50 bg-success/[0.08]",
  wrong: "border-destructive/50 bg-destructive/[0.06]",
  miss: "border-warning/50 bg-warning/[0.08]",
};

const LOCKED: Record<"probe" | "practice", string> = {
  probe: "Unlocks when your lesson plan is ready.",
  practice: "Solve or show the solution to unlock.",
};

const FOOT =
  "flex w-fit cursor-pointer items-center gap-1 rounded-md text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/25";

/** A tutor's question: open, or one graded answer to it. An answer is sent
 *  by the message box and the answer panel, never here; a finished card ends
 *  on its ? (`AskButton`) and, while the question can still be withdrawn, its
 *  overflow (`CardMore`). */
export function QuestionCard({ card }: { card: CardView }) {
  const { question, result, correct, why } = card;
  const verdict = result && VERDICT[result.verdict];
  const prediction = question.kind === "prediction";
  const written = isWritten(question);
  const marks = result?.marks;
  const side = useHasSide(question.since);
  // An open question's card has none, whatever its id's other cards have.
  const ask = !!result && side;
  const more = useCanWithdraw(question.since) && !!result;
  // The open question is answered here where the composer below sends.
  const picker = useCardPick(question);
  const open = !result;
  // A prediction never counts, so a miss is a caution, not an error.
  const tone: Tone = verdict ? (prediction && verdict.tone === "bad" ? "caution" : verdict.tone) : "plain";

  const markOf = (option: number): OptionMark | undefined => {
    if (!result || result.verdict === "withdrawn") return undefined;
    if (option === correct) return "right";
    if (option !== result.pick) return undefined;
    if (correct == null && result.verdict !== "incorrect") return undefined;
    return prediction ? "miss" : "wrong";
  };

  return (
    // Its own text is not the reply's: a tutor fence inside it is code.
    <TutorRow.Provider value={null}>
      <div
        role="group"
        aria-label={`${QUESTION_KIND[question.kind]} question`}
        data-tutor-card={question.id}
        className="my-3 flex min-w-0 flex-col gap-2.5 rounded-xl border border-border bg-card p-3.5"
      >
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold text-muted-foreground">{QUESTION_KIND[question.kind]}</span>
          {verdict && (
            <span className={cn("rounded-full px-2 py-px text-[10.5px] font-semibold leading-4", CHIP[tone])}>
              {verdict.label}
            </span>
          )}
          {marks && (
            <span className="ml-auto text-[11px] font-semibold tabular-nums text-muted-foreground">
              {`${marks.got}/${marks.of} ${marks.of === 1 ? "mark" : "marks"}`}
            </span>
          )}
        </div>
        <CompactMd text={question.stem} className="text-[13px] font-medium leading-relaxed text-foreground" />
        {!written && (
          <ul className="flex flex-col gap-1.5">
            {question.options.map((text, i) => {
              const mark = markOf(i + 1);
              if (picker) {
                const picked = picker.pick === i + 1;
                return (
                  <li key={i} className="flex">
                    <button
                      type="button"
                      aria-pressed={picked}
                      disabled={picker.locked}
                      onClick={() => picker.choose(i + 1)}
                      className={cn(
                        "flex w-full min-w-0 items-start gap-2.5 rounded-lg border bg-card px-3 py-2 text-left text-[13px] text-foreground outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/25",
                        picked ? "border-brand bg-brand/[0.08]" : "border-border",
                        picker.locked ? "cursor-default" : "cursor-pointer",
                        !picker.locked && !picked && "hover:border-ring",
                      )}
                    >
                      <OptionContent index={i} text={text} picked={picked} />
                    </button>
                  </li>
                );
              }
              // An open question nothing here answers reads as a list, not as buttons.
              if (open) {
                return (
                  <li key={i} className="flex items-start gap-2.5 px-0.5 py-1 text-[13px] text-foreground">
                    <OptionContent index={i} text={text} />
                  </li>
                );
              }
              return (
                <li
                  key={i}
                  className={cn(
                    "flex items-start gap-2.5 rounded-lg border px-3 py-2 text-[13px]",
                    mark ? OPTION[mark] : "border-border",
                    result && !mark ? "text-muted-foreground" : "text-foreground",
                  )}
                >
                  <OptionContent index={i} text={text} mark={mark} />
                </li>
              );
            })}
          </ul>
        )}
        {open && !picker && (
          <p className="my-0! text-xs text-muted-foreground">
            {written ? "Type your answer in the message box." : "To answer, type the letter in the message box, and your reasoning if you like."}
          </p>
        )}
        {marks && marks.parts.length > 0 && <PartMarks parts={marks.parts} />}
        {result?.sure != null && !prediction && <Sure value={result.sure} />}
        {/* The ? and the overflow end the footer, level with its last line. */}
        {(result?.thinking || why || ask || more) && (
          <div className="flex items-end gap-2">
            <div className="flex min-w-0 flex-1 flex-col gap-2.5">
              {result?.thinking && (
                <Disclosure label={written ? "Your answer" : "Your thinking"}>
                  {result.asTyped ? (
                    <WrittenAnswer body={result.thinking} />
                  ) : (
                    <CompactMd text={result.thinking} className="text-[13px] leading-relaxed text-foreground" />
                  )}
                </Disclosure>
              )}
              {why && <Why why={why} />}
            </div>
            {ask && <AskButton since={question.since} />}
            {more && <CardMore question={question} />}
          </div>
        )}
      </div>
    </TutorRow.Provider>
  );
}

/** Each part's marks, where the result gives them by part. */
function PartMarks({ parts }: { parts: Marks["parts"] }) {
  return (
    <ul aria-label="Marks by part" className="flex flex-wrap gap-1.5">
      {parts.map(({ part, got, of }) => (
        <li key={part} className="rounded-md bg-surface-raised px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground">
          {`(${part}) ${got}/${of}`}
        </li>
      ))}
    </ul>
  );
}

/** How sure they said they were. */
function Sure({ value }: { value: number }) {
  return (
    <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
      <span className="shrink-0">How sure</span>
      <div
        role="meter"
        aria-label="How sure"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-raised"
      >
        <div className={cn("h-full rounded-full", sureFill(value))} style={{ width: `${value}%` }} />
      </div>
      <span className="shrink-0 tabular-nums">{value}%</span>
    </div>
  );
}

/** A closed line that opens what it names in a `Fold`. */
function Disclosure({ label, openLabel = label, children }: { label: string; openLabel?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-w-0 flex-col">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={FOOT}>
        <CaretRight
          size={11}
          weight="bold"
          className={cn("shrink-0 transition-transform will-change-transform", open && "rotate-90")}
        />
        {open ? openLabel : label}
      </button>
      <Fold open={open} className="flex min-w-0 flex-col pt-1.5">
        {children}
      </Fold>
    </div>
  );
}

/** The tutor's explanation, or the lock saying when it comes. */
function Why({ why }: { why: NonNullable<CardWhy> }) {
  if (why.state === "open")
    return (
      <Disclosure label="Why" openLabel="Hide why">
        <CompactMd text={why.body} className="text-[13px] leading-relaxed text-foreground" />
      </Disclosure>
    );
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label="Why, locked" className={FOOT}>
          <LockSimple size={12} className="shrink-0" />
          Why
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-3 text-xs leading-relaxed">
        {LOCKED[why.until]}
      </PopoverContent>
    </Popover>
  );
}
