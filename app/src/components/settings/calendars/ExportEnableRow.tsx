import { useState } from "react";
import { OculusIcon } from "@/components/icons/OculusIcon";
import { TagDot } from "@/components/projects/tags/TagDot";
import { Button } from "@/components/ui/button";
import { calendarTagColor, SLOT_COLOR, SLOT_TITLE, type ExportSlot } from "@/lib/planning/calendar";

/**
 * A Turn on row at the bottom of the Mac Calendar group: "Put Oculus in your
 * calendar" while none of Oculus's calendars exists (it makes all three), or
 * one calendar that was turned off (`slot`).
 */
export function ExportEnableRow({
  slot,
  onEnable,
  onError,
}: {
  slot?: ExportSlot;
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
      data-export-enable-row={slot ?? "all"}
      className="flex items-center justify-between gap-4 py-1.5 pl-[34px]"
    >
      <span className="flex min-w-0 items-center gap-2">
        {slot ? (
          <TagDot color={calendarTagColor(SLOT_COLOR[slot])} className="size-2.5" />
        ) : (
          <span className="flex size-2.5 shrink-0 items-center justify-center text-muted-foreground">
            <OculusIcon size={12} />
          </span>
        )}
        <span className="block min-w-0 truncate text-[12.5px] text-foreground">
          {slot ? SLOT_TITLE[slot] : "Put Oculus in your calendar"}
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
