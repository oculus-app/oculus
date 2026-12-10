import { useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowUp, Sparkle } from "@phosphor-icons/react";
import { SubjectIcon } from "@/components/subjects/SubjectIcon";
import type { Suggestion } from "@/lib/activity/homeBrief";
import { TUTOR_MODES } from "@/lib/harness/tutorModes";
import type { TutorMode } from "@/lib/harness/types";
import { cn } from "@/lib/utils";
import { FOCUS } from "./Panel";
import { startChat } from "./startChat";

/**
 * Home's way into a chat: one field with the tutor modes beside it, and up to
 * three prompts written from today (`suggestions`). Sending opens a new chat
 * holding the words; nothing is sent from Home.
 */
export function HomeAsk({ suggestions }: { suggestions: Suggestion[] }) {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [mode, setMode] = useState<TutorMode>("chat");
  const id = useId();
  const empty = text.trim() === "";

  return (
    <div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!empty) startChat(navigate, text.trim(), mode);
        }}
        className="flex min-h-14 flex-wrap items-center gap-2 rounded-2xl bg-surface py-2 pr-2 pl-4 focus-within:ring-[3px] focus-within:ring-ring/30"
      >
        <Sparkle size={16} className="shrink-0 text-muted-foreground" aria-hidden />
        <label htmlFor={id} className="sr-only">
          Ask Oculus
        </label>
        <input
          id={id}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="What do you want to study today?"
          autoComplete="off"
          className="h-10 min-w-40 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground"
        />
        <div role="group" aria-label="Tutor mode" className="flex rounded-full bg-card p-0.5">
          {TUTOR_MODES.map((m) => (
            <button
              key={m.mode}
              type="button"
              title={m.line}
              aria-pressed={mode === m.mode}
              onClick={() => setMode(m.mode)}
              className={cn(
                "h-8 rounded-full px-3 text-[13px] transition-colors",
                FOCUS,
                mode === m.mode
                  ? "bg-surface-raised text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {m.label}
            </button>
          ))}
        </div>
        <button
          type="submit"
          aria-label="Open in a new chat"
          title="Open in a new chat"
          disabled={empty}
          className={cn(
            "grid size-10 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary-hover disabled:bg-surface-raised disabled:text-muted-foreground",
            FOCUS,
          )}
        >
          <ArrowUp size={16} weight="bold" />
        </button>
      </form>

      {suggestions.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2" aria-label="Suggested prompts">
          {suggestions.map((s) => (
            <li key={s.label} className="min-w-0 max-w-full">
              <button
                type="button"
                title={s.prompt}
                onClick={() => startChat(navigate, s.prompt, s.mode, s.subjectId)}
                className={cn(
                  "flex h-9 max-w-full items-center gap-2 rounded-full border border-border px-3.5 text-[13px] text-muted-foreground transition-colors hover:bg-surface hover:text-foreground",
                  FOCUS,
                )}
              >
                {s.code && <SubjectIcon code={s.code} size={12} />}
                <span className="truncate">{s.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
