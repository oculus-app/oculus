import { ArrowsClockwise, Check, CircleNotch } from "@phosphor-icons/react";
import { Section } from "@/components/settings/shared/section";
import { usePersonalForm } from "@/components/settings/instructions/usePersonalForm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { INSTRUCTIONS_MAX } from "@/lib/harness/studentInstructions";
import { NAME_MAX } from "@/lib/profile/name";

// Short lines: WebKit lays a textarea's placeholder out wider than the box.
const PLACEHOLDER = [
  "For example:",
  "Ask me a question before you explain, and give the answer once I've tried.",
  "I'm on a three-week exam plan: past papers on weekdays, a topic each weekend.",
  "Keep answers short, with worked examples.",
].join("\n");

/**
 * What Oculus calls the student, for Home's heading, and their own
 * instructions, which every new chat's brief carries to the agent
 * (docs/harness.md, "The student's instructions").
 */
export default function SettingsInstructionsPage() {
  const form = usePersonalForm();

  if (form.loadError) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-xs text-destructive">Could not read your instructions: {form.loadError}</p>
        <Button variant="ghost" size="xs" onClick={form.retry}>
          <ArrowsClockwise size={13} /> Try again
        </Button>
      </div>
    );
  }
  if (!form.loaded) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const count = form.instructions.length;
  return (
    <form
      className="flex flex-col gap-8"
      onSubmit={(e) => {
        e.preventDefault();
        void form.save();
      }}
    >
      <Section title="Your name" description="Home greets you by it.">
        <div className="settings-row flex items-start justify-between gap-6 py-2.5">
          <div className="min-w-0">
            <label htmlFor="profile-name" className="text-xs text-foreground">
              What should Oculus call you?
            </label>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {form.fromCanvas
                ? `Left blank, it's ${form.fromCanvas}, from Canvas.`
                : "Left blank, Home greets you without a name."}
            </p>
          </div>
          <div className="settings-controls w-56 shrink-0">
            <Input
              id="profile-name"
              value={form.name}
              onChange={(e) => form.setName(e.target.value)}
              placeholder={form.fromCanvas ?? "Your name"}
              maxLength={NAME_MAX}
              autoComplete="given-name"
              spellCheck={false}
              disabled={form.saving}
            />
          </div>
        </div>
      </Section>

      <Section
        title="How you like to study"
        description="Every new chat reads this first, whichever agent runs it."
      >
        <label htmlFor="student-instructions" className="text-xs text-foreground">
          Your instructions for the agents
        </label>
        <p id="student-instructions-hint" className="mt-0.5 text-[11px] text-muted-foreground">
          How you learn best, a plan you already follow, how much help you want. Chats
          already open keep what they started with.
        </p>
        <Textarea
          id="student-instructions"
          aria-describedby="student-instructions-hint student-instructions-count"
          className="mt-2.5 block min-h-40 resize-y overflow-x-hidden leading-relaxed field-sizing-fixed"
          value={form.instructions}
          onChange={(e) => form.setInstructions(e.target.value)}
          placeholder={PLACEHOLDER}
          maxLength={INSTRUCTIONS_MAX}
          disabled={form.saving}
        />
        <p
          id="student-instructions-count"
          className="mt-1.5 text-right text-[11px] tabular-nums text-muted-foreground"
        >
          {count.toLocaleString()} / {INSTRUCTIONS_MAX.toLocaleString()}
        </p>
      </Section>

      <div className="settings-actions flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={!form.dirty || form.saving}>
          {form.saving && <CircleNotch size={14} className="animate-spin" />}
          {form.saving ? "Saving…" : "Save"}
        </Button>
        <span role="status" className="text-xs text-muted-foreground">
          {form.justSaved && !form.dirty && (
            <span className="inline-flex items-center gap-1">
              <Check size={13} weight="bold" /> Saved
            </span>
          )}
        </span>
        {form.saveError && (
          <p role="alert" className="basis-full text-xs text-destructive">
            Could not save: {form.saveError}
          </p>
        )}
      </div>
    </form>
  );
}
