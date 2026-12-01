import { useEffect, useRef, type Ref } from "react";
import { paneTakesDigit } from "@/components/harness/composer/QuestionPanel";
import type { TutorAnswerFlow } from "@/components/harness/composer/useTutorAnswer";
import { KeyCap } from "@/components/harness/composer/KeyCap";
import { focusTextBox } from "@/components/harness/composer/editor/focus";
import { useTabActive, useTabId } from "@/components/tabs/TabContext";
import { Button } from "@/components/ui/button";
import { ChipRemove } from "@/components/ui/ChipRemove";
import { Slider } from "@/components/ui/slider";
import { PillTabs } from "@/components/ui/table/PillTabs";
import { answerWords, asksSure, isWritten, typingTarget, type AnswerTab, type AnswerWord, type TutorQuestion } from "@/lib/harness";
import { cn } from "@/lib/utils";
import { activePane } from "@/stores/shell/tabStore";
import { LETTERS } from "./OptionContent";
import { QUESTION_KIND } from "./kinds";
import { sureSlider } from "./sure";

const TABS = [
  { value: "answer", label: "Answer" },
  { value: "ask", label: "Ask" },
] as const;

const WORD: Record<AnswerWord, string> = {
  unknown: "I don't know",
  hint: "Hint",
  solution: "Show solution",
};

/** The option a key names: its letter, as the card shows it, or its number. */
function optionKey(key: string, count: number): number | null {
  const at = /^[1-9]$/.test(key) ? Number(key) : LETTERS.indexOf(key.toUpperCase()) + 1;
  return key.length === 1 && at >= 1 && at <= count ? at : null;
}

/**
 * The answer bar on the Chat page's composer, for the tutor's open question.
 * The question and its options stay on its card in the reply, where an option
 * is picked; this one row names the pick, takes How sure and holds the
 * question's own answers. It never wraps: as the box narrows the hint
 * shortens and then goes, and the slider gives way, while the answers and
 * the percent stay (`@container/answer`). A written question has its
 * Answer / Ask switch here. The reasoning or the answer is typed in the box below, whose Send
 * answers. A letter or a digit picks while focus is not where text is typed,
 * and a pick puts the caret in the box. The flow is `useTutorAnswer`'s.
 */
export function AnswerPanel({ flow }: { flow: TutorAnswerFlow }) {
  const root = useRef<HTMLDivElement>(null);
  const active = useTabActive();
  const paneId = useTabId();
  const latest = useRef(flow);
  latest.current = flow;

  useEffect(() => {
    if (!active) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (!paneTakesDigit(paneId, activePane()?.id)) return;
      if (typingTarget(e.target as HTMLElement | null)) return;
      const focus = document.activeElement;
      const here = focus == null || focus === document.body || root.current?.contains(focus) || !!focus.closest("[data-tutor-card]");
      const f = latest.current;
      const option = optionKey(e.key, f.question.options.length);
      if (!here || f.locked || option == null) return;
      e.preventDefault();
      f.choose(option);
      // Return then sends the pick, and words typed go with it.
      focusTextBox(root.current?.closest<HTMLElement>("[data-composer-frame]") ?? null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, paneId]);

  return (
    <AnswerPanelView
      rootRef={root}
      question={flow.question}
      pick={flow.pick}
      sure={flow.sure}
      locked={flow.locked}
      noHelp={flow.noHelp}
      needs={flow.needs}
      unmarked={flow.unmarked}
      tab={flow.tab}
      onTab={flow.setTab}
      onChoose={flow.choose}
      onSure={flow.setSure}
      onSay={flow.say}
    />
  );
}

/** The bar as drawn, given its state (tests render it alone). */
export function AnswerPanelView({
  rootRef,
  question,
  pick,
  sure,
  locked,
  noHelp = false,
  needs,
  unmarked = false,
  tab = null,
  onTab,
  onChoose,
  onSure,
  onSay,
}: {
  rootRef?: Ref<HTMLDivElement>;
  question: TutorQuestion;
  pick: number | null;
  sure: number;
  locked: string | null;
  /** A types card waits (`useTypesWaiting`). */
  noHelp?: boolean;
  needs: string | null;
  /** The last answer was never marked, and is back here. */
  unmarked?: boolean;
  /** A written question's switch; null is Answer. */
  tab?: AnswerTab | null;
  onTab?: (tab: AnswerTab) => void;
  onChoose: (option: number) => void;
  onSure: (sure: number) => void;
  onSay: (word: AnswerWord) => void;
}) {
  const written = isWritten(question);
  const asking = written && tab === "ask";
  const held = noHelp && answerWords(question.kind).some((word) => word !== "unknown");
  // Two answers of its own (Hint, Show solution) leave How sure less room.
  const crowded = answerWords(question.kind).length > 1;
  const note =
    locked ??
    needs ??
    (unmarked ? "The reply stopped before your answer was marked. It is back here: send it again." : null) ??
    (held ? "Choose question types first" : null);
  return (
    <div
      ref={rootRef}
      role="group"
      aria-label={`${QUESTION_KIND[question.kind]}: your answer`}
      data-tutor-panel={question.id}
      className="@container/answer flex min-w-0 flex-col gap-1.5 rounded-t-[inherit] px-3 py-2"
    >
      {/* One row at any width: the hint shortens, then goes; the slider gives
          way; the answers and the percent always show. */}
      <div data-answer-row data-crowded={crowded || undefined} className="group/row flex min-w-0 items-center gap-x-3 @max-[26rem]/answer:gap-x-2">
        {written ? (
          <PillTabs tabs={TABS} value={tab ?? "answer"} onChange={(next) => onTab?.(next)} className="shrink-0" />
        ) : pick != null ? (
          <span className="flex h-6 shrink-0 items-center gap-1 rounded-full bg-brand-muted pr-1 pl-2.5 text-xs font-medium text-brand">
            <span>
              <span className="@max-[23rem]/answer:group-data-[crowded]/row:sr-only">Answer </span>
              {LETTERS[pick - 1]}
            </span>
            <ChipRemove label="Clear your pick" onRemove={() => onChoose(pick)} />
          </span>
        ) : (
          <span data-answer-hint className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground @max-[21rem]/answer:hidden @max-[26rem]/answer:group-data-[crowded]/row:hidden">
            <span className="@max-[34rem]/answer:hidden">Pick an option above</span>
            <span className="@[34rem]/answer:hidden">Pick</span>
            <KeyCap>A</KeyCap>
            <span aria-hidden>to</span>
            <KeyCap>{LETTERS[Math.max(question.options.length - 1, 0)]}</KeyCap>
          </span>
        )}
        {asksSure(question.kind) && <HowSure value={sure} locked={!!locked} onChange={onSure} hidden={asking} />}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {answerWords(question.kind).map((word) => (
            <Button
              key={word}
              size="xs"
              variant="outline"
              disabled={!!locked || (noHelp && word !== "unknown")}
              onClick={() => onSay(word)}
              aria-label={WORD[word]}
              className={cn("whitespace-nowrap will-change-[opacity]", word === "unknown" && "border-dashed")}
            >
              {word === "solution" ? (
                <>
                  <span className="@max-[26rem]/answer:hidden">Show solution</span>
                  <span className="@[26rem]/answer:hidden">Solution</span>
                </>
              ) : (
                WORD[word]
              )}
            </Button>
          ))}
        </div>
      </div>
      {note && (
        <p role="status" className={cn("text-[11px]", unmarked && !locked && !needs ? "text-warning" : "text-muted-foreground")}>
          {note}
        </p>
      )}
    </div>
  );
}

/** How sure they are, 0–100, coloured by the number (`sure.ts`). */
function HowSure({
  value,
  locked,
  onChange,
  hidden,
}: {
  value: number;
  locked: boolean;
  onChange: (v: number) => void;
  /** Kept in the layout, so the Ask tab does not move what is beside it. */
  hidden: boolean;
}) {
  return (
    <div
      inert={hidden}
      aria-hidden={hidden || undefined}
      // A drag's release hands the caret back to the box, so the words typed
      // next are reasoning and never a letter that changes the pick.
      onPointerUp={(e) => focusTextBox(e.currentTarget.closest<HTMLElement>("[data-composer-frame]"))}
      className={cn("flex min-w-0 flex-1 items-center gap-2.5 whitespace-nowrap text-[11px] text-muted-foreground @max-[26rem]/answer:gap-2", hidden && "invisible")}
    >
      {/* Beside two answers in a narrow box the label gives its room to the slider. */}
      <span className="shrink-0 @max-[23rem]/answer:group-data-[crowded]/row:sr-only">How sure</span>
      <Slider
        aria-label="How sure"
        value={[value]}
        min={0}
        max={100}
        step={5}
        disabled={locked}
        onValueChange={([next]) => onChange(next)}
        className={cn("min-w-12 flex-1 [&_[data-slot=slider-track]]:bg-border", sureSlider(value))}
      />
      <span className="w-9 shrink-0 text-right tabular-nums">{value}%</span>
    </div>
  );
}
