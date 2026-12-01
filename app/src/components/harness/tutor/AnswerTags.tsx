import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { AnswerMessage, AnswerWord } from "@/lib/harness/tutorAnswers";
import { LETTERS } from "./OptionContent";

const WORD: Record<AnswerWord, string> = {
  unknown: "I don't know",
  hint: "Hint used",
  solution: "Solution shown",
};

const TAG = "rounded-full border border-border bg-surface px-2 py-px text-[11px] font-medium leading-4 text-muted-foreground";

/** What an answer message says besides the thinking, over its bubble: the
 *  option by the letter its card gives it, and How sure. */
export function AnswerTags({ answer }: { answer: AnswerMessage }) {
  const { said, sure } = answer;
  return (
    <div className="flex flex-wrap justify-end gap-1">
      {said.kind === "option" ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className={TAG}>{`Answer ${LETTERS[said.pick - 1] ?? said.pick}`}</span>
          </TooltipTrigger>
          <TooltipContent>{said.text}</TooltipContent>
        </Tooltip>
      ) : said.kind === "written" ? (
        <span className={TAG}>Answer</span>
      ) : (
        <span className={TAG}>{WORD[said.kind]}</span>
      )}
      {sure != null && <span className={`${TAG} tabular-nums`}>{`${sure}% sure`}</span>}
    </div>
  );
}
