import { useState } from "react";
import { CircleNotch } from "@phosphor-icons/react";

import { SKILL_LINK_FORMS, parseSkillSource } from "@/lib/harness/extras";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

const REFUSED = `That is not a link Oculus can read. Use ${SKILL_LINK_FORMS}.`;

/**
 * The pasted link. Continue waits for text `parseSkillSource` can read; a
 * refusal (the page's, or Rust's on fetch) is said under the field. While
 * the fetch runs the field and Continue are busy; Cancel still closes.
 */
export function LinkStep({
  text,
  onText,
  error,
  busy,
  onContinue,
  onCancel,
}: {
  text: string;
  onText: (text: string) => void;
  /** Rust's refusal of the last fetch. */
  error: string | null;
  busy: boolean;
  onContinue: () => void;
  onCancel: () => void;
}) {
  // The page's own refusal waits for Enter or for the field to lose focus.
  const [judged, setJudged] = useState(false);
  const plausible = parseSkillSource(text) != null;
  const shown = error ?? (judged && text.trim() && !plausible ? REFUSED : null);

  const submit = () => {
    if (plausible && !busy) onContinue();
    else setJudged(true);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Add a skill</DialogTitle>
        <DialogDescription>Paste a link from GitHub or skills.sh.</DialogDescription>
      </DialogHeader>
      <div className="space-y-2">
        <Input
          autoFocus
          aria-label="Link to a skill"
          aria-invalid={shown != null}
          aria-describedby="add-skill-link-note"
          value={text}
          disabled={busy}
          onChange={(e) => {
            onText(e.target.value);
            setJudged(false);
          }}
          onBlur={() => setJudged(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          }}
          placeholder="owner/repo, or a GitHub or skills.sh link"
          spellCheck={false}
          autoComplete="off"
        />
        <p
          id="add-skill-link-note"
          data-selectable={shown ? true : undefined}
          className={shown ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
        >
          {shown ?? `Takes ${SKILL_LINK_FORMS}. You see what it holds before anything is installed.`}
        </p>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={!plausible || busy} aria-busy={busy}>
          {busy && <CircleNotch size={13} className="animate-spin" />}
          {busy ? "Reading…" : "Continue"}
        </Button>
      </DialogFooter>
    </>
  );
}
