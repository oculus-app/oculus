import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { versionTitle, type DocumentVersion } from "@/lib/notes/documentVersions";
import { shortcut } from "@/lib/platform";

/** "v3 · Draft" names itself; a bare snapshot time reads as a date, not a
 *  version, so it says so. */
function replaceTarget(v: DocumentVersion): string {
  return v.kind === "checkpoint" && v.number != null ? versionTitle(v) : `the version from ${versionTitle(v)}`;
}

/** The confirmations before Replace current and a checkpoint's delete. */
export function HistoryDialogs({
  selected,
  confirm,
  busy,
  onCancel,
  onReplace,
  onDelete,
}: {
  selected: DocumentVersion | null;
  confirm: "replace" | "delete" | null;
  busy: string | null;
  onCancel: () => void;
  onReplace: (v: DocumentVersion) => Promise<void>;
  onDelete: (v: DocumentVersion) => Promise<void>;
}) {
  return (
    <>
      <ConfirmDialog
        open={confirm === "replace" && !!selected}
        onCancel={onCancel}
        title={selected ? `Replace the note with ${replaceTarget(selected)}?` : ""}
        description={`The note's text is swapped for this version's. What's in the note now is saved to History first, so nothing is lost, and ${shortcut("mod+Z")} undoes it.`}
        confirmLabel="Replace note"
        cancelLabel="Cancel"
        confirmVariant="default"
        busyLabel="Replacing…"
        busy={busy === "replace"}
        onConfirm={async () => {
          if (selected) await onReplace(selected);
          onCancel();
        }}
      />
      <ConfirmDialog
        open={confirm === "delete" && !!selected}
        onCancel={onCancel}
        title={selected ? `Delete ${versionTitle(selected)}?` : ""}
        description="This saved version is gone for good. The note itself doesn't change."
        confirmLabel="Delete"
        busyLabel="Deleting…"
        busy={busy === "delete"}
        onConfirm={async () => {
          if (selected) await onDelete(selected);
          onCancel();
        }}
      />
    </>
  );
}
