import type { ReactNode } from "react";
import { ArrowsInSimple, ArrowsOutSimple } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { asCode, asText, readCode } from "@/lib/harness/codeDraft";
import { withLanguage } from "@/lib/harness/tutorAnswers";

/** Radix takes no empty value, so plain code is named. */
const PLAIN = "plain";

/** Tags `codeLanguage` has a grammar for. */
const LANGUAGES: [tag: string, label: string][] = [
  [PLAIN, "Plain"],
  ["python", "Python"],
  ["r", "R"],
  ["matlab", "MATLAB"],
  ["java", "Java"],
  ["c", "C"],
  ["cpp", "C++"],
  ["javascript", "JavaScript"],
  ["typescript", "TypeScript"],
  ["sql", "SQL"],
  ["haskell", "Haskell"],
  ["rust", "Rust"],
  ["go", "Go"],
  ["bash", "Shell"],
  ["html", "HTML"],
  ["css", "CSS"],
  ["json", "JSON"],
];

const TRIGGER =
  "gap-1 border-0 px-1.5 py-0 text-[11px] text-muted-foreground shadow-none data-[size=sm]:h-6 dark:bg-transparent [&_svg]:size-3";

/** A box's Text / Code menu and, in code, its language. `onDone` runs as a
 *  menu closes, to give the box back its focus. */
export function FormatControls({
  draft,
  onDraft,
  language,
  onLanguage,
  onDone,
}: {
  draft: string;
  onDraft: (draft: string) => void;
  /** What Code opens with. */
  language: string;
  onLanguage: (language: string) => void;
  onDone: () => void;
}) {
  const code = readCode(draft);
  const tag = code?.language || PLAIN;
  // A tag typed after backticks may be none of the listed ones.
  const listed = LANGUAGES.some(([t]) => t === tag) ? LANGUAGES : [...LANGUAGES, [tag, tag] as [string, string]];
  const refocus = (e: Event) => {
    e.preventDefault();
    onDone();
  };
  return (
    <>
      <Select value={code ? "code" : "text"} onValueChange={(next) => onDraft(next === "code" ? asCode(draft, language) : asText(draft))}>
        <SelectTrigger size="sm" aria-label="Text or code" className={TRIGGER}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent onCloseAutoFocus={refocus}>
          <SelectItem value="text">Text</SelectItem>
          <SelectItem value="code">Code</SelectItem>
        </SelectContent>
      </Select>
      {code && (
        <Select
          value={tag}
          onValueChange={(next) => {
            const picked = next === PLAIN ? "" : next;
            onLanguage(picked);
            onDraft(withLanguage(draft, picked));
          }}
        >
          <SelectTrigger size="sm" aria-label="Code language" className={TRIGGER}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent onCloseAutoFocus={refocus} className="max-h-64">
            {listed.map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </>
  );
}

export function ExpandButton({ expanded, onToggle }: { expanded: boolean; onToggle: () => void }) {
  const label = expanded ? "Shrink the box" : "Expand the box";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={label}
          aria-pressed={expanded}
          onClick={onToggle}
          className="ml-auto shrink-0 text-muted-foreground"
        >
          {expanded ? <ArrowsInSimple /> : <ArrowsOutSimple />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** The slim row above a tutoring box. */
export function BoxBar({ children }: { children: ReactNode }) {
  return <div className="flex h-6 min-w-0 shrink-0 items-center gap-1">{children}</div>;
}
