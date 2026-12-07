import { useState } from "react";
import { OculusIcon } from "@/components/icons/OculusIcon";
import { Button } from "@/components/ui/button";

/**
 * Shown at the bottom of the Mac Calendar group while no export calendar row
 * exists. Creates an "Oculus" calendar in iCloud (else On My Mac) and pushes
 * chosen layers to it.
 */
export function ExportEnableRow({
  onEnable,
  onError,
}: {
  onEnable: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);

  const handleTurnOn = () => {
    setBusy(true);
    onEnable()
      .catch((e) => onError(String(e)))
      .finally(() => setBusy(false));
  };

  return (
    <div
      data-export-enable-row
      className="flex items-center justify-between gap-4 py-1.5 pl-[34px]"
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="flex size-2.5 shrink-0 items-center justify-center text-muted-foreground">
          <OculusIcon size={12} />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[12.5px] text-foreground">
            Put Oculus in your calendar
          </span>
          <span className="block truncate text-[11px] text-muted-foreground">
            Classes, deadlines, notes and tasks in Calendar; notes sync both ways
          </span>
        </span>
      </span>
      <Button
        variant="outline"
        size="xs"
        disabled={busy}
        onClick={handleTurnOn}
        className="shrink-0"
      >
        {busy ? "Turning on…" : "Turn on"}
      </Button>
    </div>
  );
}
