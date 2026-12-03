import { useMemo, useRef, useState } from "react";

import {
  harnessSkillDiscard,
  harnessSkillFetch,
  harnessSkillInstall,
  skillNameProblem,
  suggestSkillName,
  type Extras,
  type SkillReview,
} from "@/lib/harness/extras";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { LinkStep } from "./LinkStep";
import { PickStep } from "./PickStep";
import { ReviewStep } from "./ReviewStep";

/** A fetched repository and what the student has chosen from it. */
interface Flow {
  review: SkillReview;
  picked: Set<string>;
  /** "Install as" names for picks whose own name is taken. */
  names: Map<string, string>;
}

/**
 * Add skill: a pasted link, the repository's skills to pick from when it has
 * several, then a review of each pick before Install. Every failure is said
 * in the dialog. The staged fetch is discarded when the dialog closes or goes
 * back to the link without installing; only Install here installs, and only
 * a fetch this dialog made.
 */
export function AddSkillDialog({
  open,
  onOpenChange,
  taken,
  onInstalled,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Names a new skill may not take (`takenSkillNames`). */
  taken: ReadonlySet<string>;
  onInstalled: (extras: Extras) => void;
}) {
  const [text, setText] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [step, setStep] = useState<"link" | "pick" | "review">("link");
  const [at, setAt] = useState(0);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  /** The fetch whose answer is still wanted; a closed dialog or a new fetch drops it. */
  const want = useRef(0);

  const discard = (f: Flow | null) => {
    if (f) void harnessSkillDiscard(f.review.id).catch(() => {});
  };

  const reset = () => {
    want.current++;
    setText("");
    setLinkError(null);
    setFetching(false);
    setFlow(null);
    setStep("link");
    setAt(0);
    setInstalling(false);
    setInstallError(null);
  };

  // Closing keeps nothing staged. The page closes the dialog only through here.
  const close = (next: boolean) => {
    if (next) return onOpenChange(true);
    if (installing) return;
    discard(flow);
    reset();
    onOpenChange(false);
  };

  const fetchLink = (link = text) => {
    const ticket = ++want.current;
    setFetching(true);
    setLinkError(null);
    harnessSkillFetch(link.trim()).then(
      (review) => {
        if (ticket !== want.current) {
          void harnessSkillDiscard(review.id).catch(() => {});
          return;
        }
        const only = review.skills.length === 1;
        const picked = new Set(review.skills.filter((s) => only || s.picked).map((s) => s.name));
        const names = new Map<string, string>();
        for (const s of review.skills) if (s.clash) names.set(s.name, suggestSkillName(s.name, taken));
        setFlow({ review, picked, names });
        setFetching(false);
        setAt(0);
        // A link that named its skill goes straight to that skill's review.
        const named = review.source.skill != null && picked.size === 1;
        setStep(only || named ? "review" : "pick");
      },
      (e) => {
        if (ticket !== want.current) return;
        setFetching(false);
        setLinkError(String(e));
      },
    );
  };

  const backToLink = () => {
    discard(flow);
    setFlow(null);
    setInstallError(null);
    setStep("link");
  };

  const picks = useMemo(
    () => (flow ? flow.review.skills.filter((s) => flow.picked.has(s.name)) : []),
    [flow],
  );

  // Each "Install as" name against the skills here and the other picks' names.
  const problems = useMemo(() => {
    const out = new Map<string, string>();
    if (!flow) return out;
    const finals = picks.map((s) => (s.clash ? flow.names.get(s.name) ?? "" : s.name));
    picks.forEach((s, i) => {
      if (!s.clash) return;
      const others = new Set([...taken, ...finals.filter((_, j) => j !== i)]);
      const problem = skillNameProblem(finals[i], others);
      if (problem) out.set(s.name, problem);
    });
    return out;
  }, [flow, picks, taken]);

  const install = () => {
    if (!flow || problems.size > 0) return;
    setInstalling(true);
    setInstallError(null);
    const chosen = picks.map((s) => ({ name: s.name, as: s.clash ? flow.names.get(s.name) ?? null : null }));
    harnessSkillInstall(flow.review.id, chosen).then(
      (extras) => {
        onInstalled(extras);
        // Rust removed the staging with the install.
        reset();
        onOpenChange(false);
      },
      (e) => {
        setInstalling(false);
        setInstallError(String(e));
      },
    );
  };

  const reviewing = step === "review" && flow != null && picks.length > 0;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        className={cn(reviewing && "flex h-[min(85vh,760px)] flex-col gap-0 p-0 sm:max-w-5xl")}
        onOpenAutoFocus={reviewing ? (e) => e.preventDefault() : undefined}
      >
        {step === "link" || !flow ? (
          <LinkStep
            text={text}
            onText={(t) => {
              setText(t);
              setLinkError(null);
            }}
            error={linkError}
            busy={fetching}
            onContinue={() => fetchLink()}
            onPickLink={(url) => {
              setText(url);
              fetchLink(url);
            }}
            onCancel={() => close(false)}
          />
        ) : step === "pick" ? (
          <PickStep
            review={flow.review}
            picked={flow.picked}
            onToggle={(name, on) =>
              setFlow((f) => {
                if (!f) return f;
                const picked = new Set(f.picked);
                if (on) picked.add(name);
                else picked.delete(name);
                return { ...f, picked };
              })
            }
            onBack={backToLink}
            onReview={() => {
              setAt(0);
              setInstallError(null);
              setStep("review");
            }}
          />
        ) : (
          <ReviewStep
            review={flow.review}
            picks={picks}
            at={Math.min(at, picks.length - 1)}
            onAt={setAt}
            names={flow.names}
            problems={problems}
            onName={(skill, name) =>
              setFlow((f) => (f ? { ...f, names: new Map(f.names).set(skill, name) } : f))
            }
            busy={installing}
            error={installError}
            onBack={flow.review.skills.length > 1 ? () => setStep("pick") : backToLink}
            onInstall={install}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
