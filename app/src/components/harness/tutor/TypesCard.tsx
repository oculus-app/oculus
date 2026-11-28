import { useState } from "react";
import { CompactMd } from "@/components/markdown/MdComponents";
import { useSendGuard } from "@/components/harness/composer/useSendGuard";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  commandError,
  harnessSetTutorTypes,
  KEEP_TYPES_MESSAGE,
  cardTicks,
  readTutorTypes,
  toggleType,
  TUTOR_TYPES,
  typeNames,
  typesMessage,
  type HarnessItem,
} from "@/lib/harness";
import type { TypesCardView } from "@/lib/harness/tutorCards";
import { cn } from "@/lib/utils";
import { useHarnessStore } from "@/stores/chat/harnessStore";
import { TutorRow, useTutorThread } from "./context";

const NONE: HarnessItem[] = [];

/**
 * The question types the tutor proposes. While it waits in a tutoring chat the
 * student ticks any of the five and presses Use these, which saves them and
 * then sends them, or, where types are already chosen, keeps those. Once
 * answered it is read-only (`TypesCardView`).
 */
export function TypesCard({ proposal }: { proposal: TypesCardView }) {
  const thread = useTutorThread();
  const id = thread?.id ?? null;
  const mode = useHarnessStore((s) => s.threads.find((t) => t.id === id)?.tutor_mode ?? "chat");
  const saved = useHarnessStore((s) => s.threads.find((t) => t.id === id)?.tutor_types);
  const queued = useHarnessStore((s) => id != null && (s.queued[id]?.length ?? 0) > 0);
  const running = thread?.running ?? false;
  const { out, deliver } = useSendGuard(`types:${id}`, { running, queued, items: thread?.items ?? NONE });
  const [ticked, setTicked] = useState(proposal.types);
  const [refused, setRefused] = useState<string | null>(null);
  /** Whether Keep current showed at the press: saving a first choice must not
   *  put it up while the message is still going. */
  const [hadList, setHadList] = useState(false);

  const { state } = proposal;
  const live = state === "waiting" && thread != null && mode !== "chat";
  const locked = running || queued || out;
  const inForce = readTutorTypes(saved);
  const list = inForce.length > 0;
  const shown = cardTicks(state, ticked, inForce);

  const press = (act: () => Promise<void>) => {
    if (locked) return;
    setRefused(null);
    setHadList(list);
    deliver(async () => {
      try {
        await act();
        return null;
      } catch (e) {
        const reason = commandError(e);
        setRefused(reason);
        return reason;
      }
    });
  };
  // Saved first, so the run the message starts already carries them.
  const use = () =>
    press(async () => {
      await harnessSetTutorTypes(thread!.id, ticked);
      await thread!.send(typesMessage(ticked));
    });
  const keep = () => press(() => thread!.send(KEEP_TYPES_MESSAGE));

  return (
    // Its own text is not the reply's: a tutor fence inside it is code.
    <TutorRow.Provider value={null}>
      <div
        role="group"
        aria-label="Question types"
        className="my-3 flex min-w-0 flex-col gap-2.5 rounded-xl border border-border bg-card p-3.5"
      >
        <span className="text-[11px] font-semibold text-muted-foreground">Question types</span>
        {proposal.why && <CompactMd text={proposal.why} className="text-[13px] leading-relaxed text-foreground" />}
        <div className="flex flex-wrap gap-1.5">
          {TUTOR_TYPES.map((t) => {
            const on = shown.includes(t.type);
            return (
              <label
                key={t.type}
                className={cn(
                  "flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[13px]",
                  on ? "border-brand/50 text-foreground" : "border-border text-muted-foreground",
                  live && !locked && "cursor-pointer",
                )}
              >
                <Checkbox
                  checked={on}
                  disabled={!live || locked}
                  onCheckedChange={() => setTicked(toggleType(ticked, t.type))}
                />
                {t.label}
              </label>
            );
          })}
        </div>
        {live && (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" disabled={locked || !ticked.length} onClick={use}>
              Use these
            </Button>
            {(out ? hadList : list) && (
              <Button size="xs" variant="outline" disabled={locked} onClick={keep}>
                Keep current
              </Button>
            )}
            {!ticked.length && <span className="text-[11px] text-muted-foreground">Tick at least one</span>}
          </div>
        )}
        {refused && (
          <div role="alert" className="text-[11px] leading-relaxed text-destructive">
            {refused}
          </div>
        )}
        {typeof state === "object" && (
          <span className="text-xs text-muted-foreground">
            {state.kept ? "You kept your current types." : `You chose ${typeNames(state.types).join(", ")}.`}
          </span>
        )}
      </div>
    </TutorRow.Provider>
  );
}
