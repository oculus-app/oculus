import { useEffect, useRef, type ReactNode, type Ref } from "react";
import { paneTakesDigit } from "@/components/harness/composer/QuestionPanel";
import type { TutorAnswerFlow } from "@/components/harness/composer/useTutorAnswer";
import { CompactMd } from "@/components/markdown/MdComponents";
import { useTabActive, useTabId } from "@/components/tabs/TabContext";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { PillTabs } from "@/components/ui/table/PillTabs";
import { useScrollFade } from "@/hooks/ui/useScrollFade";
import { answerWords, asksSure, isWritten, typingTarget, type AnswerTab, type AnswerWord, type TutorQuestion } from "@/lib/harness";
import { copyAsMarkdown } from "@/lib/markdown/selection";
import { cn } from "@/lib/utils";
import { activePane } from "@/stores/shell/tabStore";
import { OptionContent } from "./OptionContent";
import { QUESTION_KIND } from "./kinds";

const TABS = [
  { value: "answer", label: "Answer" },
  { value: "ask", label: "Ask" },
] as const;

const WORD: Record<AnswerWord, string> = {
  unknown: "I don't know",
  hint: "Hint",
  solution: "Show solution",
};

/** Where the slider's thumb rests before the student has set it. */
const UNSET = 50;

/**
 * The tutor's open question, docked on the Chat page's composer: its options
 * or, for a written one, the Answer / Ask switch, then How sure and the
 * panel's own answers. The thinking or the answer is typed in the box below,
 * whose Send answers. Digits pick while focus is not where text is typed. A
 * check arrives closed; a locked panel is read-only. The flow is
 * `useTutorAnswer`'s; this only draws it.
 */
export function AnswerPanel({ flow }: { flow: TutorAnswerFlow }) {
  const root = useRef<HTMLDivElement>(null);
  const active = useTabActive();
  const paneId = useTabId();
  const latest = useRef(flow);
  latest.current = flow;

  // The question tray's rule: the focused pane of the active tab, with focus
  // on nothing in particular or inside this panel.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (!paneTakesDigit(paneId, activePane()?.id)) return;
      if (typingTarget(e.target as HTMLElement | null)) return;
      const focus = document.activeElement;
      if (focus != null && focus !== document.body && !root.current?.contains(focus)) return;
      const f = latest.current;
      if (!f.open || f.locked || !/^[1-9]$/.test(e.key) || Number(e.key) > f.question.options.length) return;
      e.preventDefault();
      f.choose(Number(e.key));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, paneId]);

  return (
    <AnswerPanelView
      rootRef={root}
      question={flow.question}
      open={flow.open}
      pick={flow.pick}
      sure={flow.sure}
      locked={flow.locked}
      noHelp={flow.noHelp}
      needs={flow.needs}
      tab={flow.tab}
      onTab={flow.setTab}
      onOpen={flow.setOpen}
      onChoose={flow.choose}
      onSure={flow.setSure}
      onSay={flow.say}
    />
  );
}

/** The panel as drawn, given its state (tests render it alone). */
export function AnswerPanelView({
  rootRef,
  question,
  open,
  pick,
  sure,
  locked,
  noHelp = false,
  needs,
  tab = null,
  onTab,
  onOpen,
  onChoose,
  onSure,
  onSay,
}: {
  rootRef?: Ref<HTMLDivElement>;
  question: TutorQuestion;
  open: boolean;
  pick: number | null;
  sure: number | null;
  locked: string | null;
  /** A types card waits (`useTypesWaiting`). */
  noHelp?: boolean;
  needs: string | null;
  /** A written question's switch; null is Answer. */
  tab?: AnswerTab | null;
  onTab?: (tab: AnswerTab) => void;
  onOpen: (open: boolean) => void;
  onChoose: (option: number) => void;
  onSure: (sure: number) => void;
  onSay: (word: AnswerWord) => void;
}) {
  const written = isWritten(question);
  const asking = written && tab === "ask";
  const held = noHelp && answerWords(question.kind).some((word) => word !== "unknown");
  const note = locked ?? needs ?? (held ? "Answer the question types card first" : null);
  return (
    <div
      ref={rootRef}
      role="group"
      aria-label={`${QUESTION_KIND[question.kind]} question to answer`}
      data-tutor-panel={question.id}
      className="flex min-w-0 flex-col gap-2.5 rounded-t-[inherit] px-3.5 py-2.5"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="shrink-0 text-[11px] font-semibold text-muted-foreground">{QUESTION_KIND[question.kind]}</span>
        {!open && (
          <span className="min-w-0 truncate text-[11px] text-muted-foreground">{locked ?? "A question is waiting"}</span>
        )}
        {written && open && !locked && (
          <PillTabs tabs={TABS} value={tab ?? "answer"} onChange={(next) => onTab?.(next)} className="ml-1" />
        )}
        <Button
          size="xs"
          variant={open ? "ghost" : "outline"}
          aria-expanded={open}
          onClick={() => onOpen(!open)}
          className={cn("ml-auto will-change-[opacity]", open && "text-muted-foreground")}
        >
          {open ? "Hide" : "Open"}
        </Button>
      </div>
      {open && (
        <>
          <Scroll question={question}>
            <div data-selectable onCopy={copyAsMarkdown} className="min-w-0">
              <CompactMd text={question.stem} className="text-[13px] font-medium leading-relaxed text-foreground" />
            </div>
            {!written && (
              <ul className="flex flex-col gap-1.5">
                {question.options.map((text, i) => {
                  const picked = pick === i + 1;
                  return (
                    <li key={i} className="flex">
                      <button
                        type="button"
                        aria-pressed={picked}
                        disabled={!!locked}
                        onClick={() => onChoose(i + 1)}
                        className={cn(
                          "flex w-full min-w-0 items-start gap-2.5 rounded-lg border bg-card px-3 py-2 text-left text-[13px] text-foreground outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/25",
                          picked ? "border-brand bg-brand/[0.08]" : "border-border",
                          locked ? "cursor-default" : "cursor-pointer",
                          !locked && !picked && "hover:border-ring",
                        )}
                      >
                        <OptionContent index={i} text={text} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Scroll>
          {asksSure(question.kind) && <HowSure value={sure} locked={!!locked} onChange={onSure} hidden={asking} />}
          <div className="flex flex-wrap items-center gap-1.5">
            {answerWords(question.kind).map((word) => (
              <Button
                key={word}
                size="xs"
                variant="outline"
                disabled={!!locked || (noHelp && word !== "unknown")}
                onClick={() => onSay(word)}
                className={cn("will-change-[opacity]", word === "unknown" && "border-dashed")}
              >
                {WORD[word]}
              </Button>
            ))}
            {note && (
              <span role="status" className="ml-auto text-right text-[11px] text-muted-foreground">
                {note}
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** The question and its options, scrolling within a cap so a long one never
 *  pushes the conversation off a short pane. */
function Scroll({ question, children }: { question: TutorQuestion; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollFade(ref, "y", question.key);
  return (
    <div ref={ref} className="max-h-[min(36vh,22rem)] min-w-0 overflow-y-auto">
      <div className="flex flex-col gap-2.5 p-0.5">{children}</div>
    </div>
  );
}

/** How sure they are, 0–100. Unset until pressed or moved. */
function HowSure({
  value,
  locked,
  onChange,
  hidden,
}: {
  value: number | null;
  locked: boolean;
  onChange: (v: number) => void;
  /** Kept in the layout, so the Ask tab does not move what is below. */
  hidden: boolean;
}) {
  return (
    <div inert={hidden} aria-hidden={hidden || undefined} className={cn("flex items-center gap-3 text-[11px] text-muted-foreground", hidden && "invisible")}>
      <span className="shrink-0">How sure</span>
      <Slider
        aria-label="How sure"
        value={[value ?? UNSET]}
        min={0}
        max={100}
        step={5}
        disabled={locked}
        onValueChange={([next]) => onChange(next)}
        // A press where the thumb already rests changes no value, so it sets one.
        onPointerDown={() => value == null && !locked && onChange(UNSET)}
        className={cn(
          "min-w-0 flex-1",
          value == null &&
            "[&_[data-slot=slider-range]]:bg-transparent [&_[data-slot=slider-thumb]]:border-muted-foreground [&_[data-slot=slider-thumb]]:opacity-50",
        )}
      />
      <span className="w-12 shrink-0 text-right tabular-nums">{value == null ? "Not set" : `${value}%`}</span>
    </div>
  );
}
