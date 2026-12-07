import { useState } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { DbTaskWithProject } from "@/lib/planning/projects";

/**
 * Asks once before deleting tasks from the list (the bar's `···` or a row's
 * menu): the count, and that sub-tasks go with their parents when any of
 * them has some. A failure stays in the dialog with its reason.
 */
export function DeleteTasksDialog({ tasks, allTasks, onCancel, onDelete, onDone }: {
  /** `null` is closed. */
  tasks: DbTaskWithProject[] | null;
  /** Every task, to know which of these have sub-tasks. */
  allTasks: DbTaskWithProject[];
  onCancel: () => void;
  onDelete: (tasks: DbTaskWithProject[]) => Promise<void>;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = tasks ?? [];
  const n = shown.length;
  const ids = new Set(shown.map((t) => t.id));
  const kids = allTasks.some((t) => t.parent_id != null && ids.has(t.parent_id));
  const description = n === 1
    ? `“${shown[0].title}” is deleted for good${kids ? ", with its sub-tasks" : ""}.`
    : `These ${n} tasks are deleted for good${kids ? ", and sub-tasks go with their parents" : ""}.`;

  return (
    <ConfirmDialog
      open={tasks != null}
      title={n === 1 ? "Delete this task?" : `Delete ${n} tasks?`}
      description={description}
      confirmLabel={n === 1 ? "Delete" : `Delete ${n} tasks`}
      busyLabel="Deleting…"
      busy={busy}
      onCancel={() => {
        setError(null);
        onCancel();
      }}
      onConfirm={() => {
        setBusy(true);
        setError(null);
        onDelete(shown)
          .then(() => onDone())
          .catch((e) => setError(e instanceof Error ? e.message : String(e)))
          .finally(() => setBusy(false));
      }}
    >
      {error && <p role="alert" className="text-[12.5px] text-destructive">{error}</p>}
    </ConfirmDialog>
  );
}
