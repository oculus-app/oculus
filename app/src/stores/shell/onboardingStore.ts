import { create } from "zustand";
import { setOnboarding } from "@/lib/db/onboarding";
import type { StepId } from "@/lib/onboarding/steps";

/** Whether onboarding replaces the shell. Null until the launch gate
 *  (`hooks/shell/useOnboardingGate.ts`) decides; a store so Settings can
 *  reopen it without a reload. `acknowledgedAt` is this run's tick on
 *  Welcome's data-flow acknowledgment, saved with the row when setup ends. */
interface OnboardingState {
  open: boolean | null;
  acknowledgedAt: string | null;
}

export const useOnboardingStore = create<OnboardingState>(() => ({ open: null, acknowledgedAt: null }));

/** Welcome's acknowledgment ticked (now) or cleared. */
export function acknowledgeDataFlows(ticked: boolean): void {
  useOnboardingStore.setState({ acknowledgedAt: ticked ? new Date().toISOString() : null });
}

/** Settings' "Run setup again": a row with `completedAt: null` reopens it on
 *  the next launch too, until it is finished. The acknowledgment is asked
 *  again. */
export async function reopenOnboarding(): Promise<void> {
  await setOnboarding({ completedAt: null, skipped: [] });
  useOnboardingStore.setState({ open: true, acknowledgedAt: null });
}

export async function finishOnboarding(skipped: StepId[]): Promise<void> {
  const { acknowledgedAt } = useOnboardingStore.getState();
  await setOnboarding({
    completedAt: new Date().toISOString(),
    skipped,
    ...(acknowledgedAt ? { acknowledgedAt } : {}),
  });
  useOnboardingStore.setState({ open: false });
}
