import { openUrl } from "@tauri-apps/plugin-opener";
import { Button } from "@/components/ui/button";
import {
  MAC_DENIED_MESSAGE,
  MAC_PRIVACY_CALENDARS_URL,
  type MacCalendarStatus,
} from "@/lib/planning/calendar";

function deniedCopy(status: MacCalendarStatus): string {
  if (status === "restricted") {
    return `${MAC_DENIED_MESSAGE}. Calendar access is restricted on this Mac.`;
  }
  if (status === "writeOnly") {
    return `${MAC_DENIED_MESSAGE}. Allow Full Access in Privacy settings to import calendars.`;
  }
  return MAC_DENIED_MESSAGE;
}

/**
 * Shown inside the Mac Calendar group when macOS Calendar permission is denied,
 * restricted or write-only. Opens System Settings → Privacy & Security → Calendars.
 */
export function MacCalendarDenied({
  status,
  onError,
}: {
  status: MacCalendarStatus;
  onError: (message: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-2 pl-[34px]">
      <span className="text-xs text-muted-foreground">{deniedCopy(status)}</span>
      <Button
        variant="outline"
        size="xs"
        onClick={() => {
          void openUrl(MAC_PRIVACY_CALENDARS_URL).catch((e) => onError(String(e)));
        }}
      >
        Open Privacy settings
      </Button>
    </div>
  );
}
