import { Button } from "@/components/ui/button";
import { useTutorActions } from "./context";

/** Under the plan's map: agree to it, or say what to change in the box. */
export function PlanButtons() {
  const actions = useTutorActions();
  if (!actions?.live) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle px-3 py-2">
      <Button size="xs" disabled={actions.locked || actions.paused} onClick={actions.start}>
        Start lesson
      </Button>
      <Button size="xs" variant="outline" onClick={actions.change}>
        Change something
      </Button>
    </div>
  );
}
