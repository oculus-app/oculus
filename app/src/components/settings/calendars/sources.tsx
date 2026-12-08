import type { ComponentType } from "react";
import { AppleLogo, LinkSimple, type Icon, type IconWeight } from "@phosphor-icons/react";
import type { DbExternalCalendar, ExternalSource } from "@/lib/db";
import {
  connectMacCalendar,
  deleteCalendarLinkUrl,
  disconnectMacCalendars,
  fetchMacCalendarRows,
  isMacImportConnected,
  isMacOS,
  raiseFirstFailure,
  refreshLinkCalendars,
  syncCalendars,
  syncMacExport,
} from "@/lib/planning/calendar";
import { AddLinkDialog } from "./AddLinkDialog";

/**
 * What Settings → Calendars knows about each source, and the slots the
 * sources fill: a calendar link (`.ics`) and the Mac's Calendar. A group's
 * Refresh, and the row menu's Refresh now, show only once its source has a
 * `refresh`; `onRemove` runs before a row is deleted (a link's keychain entry).
 */
export interface CalendarSourceSpec {
  label: string;
  detail: string;
  icon: Icon;
  iconWeight?: IconWeight;
  /** Re-read these calendars and write their events (`replaceExternalEvents`). */
  refresh?: (calendars: DbExternalCalendar[], scope?: "group" | "row") => Promise<void>;
  /** Clean up what the source keeps outside the table before a row goes. */
  onRemove?: (calendar: DbExternalCalendar) => Promise<void>;
  /** Remove the whole source connection from its group ⋯ menu. */
  onDisconnect?: (calendars: DbExternalCalendar[]) => Promise<void>;
  /** Shown under Disconnect in the group ⋯ menu. */
  disconnectNote?: string;
  /** Whether individual rows offer Remove in their ⋯ menu (default true). */
  removableRows?: boolean;
}

export const CALENDAR_SOURCES: Record<ExternalSource, CalendarSourceSpec> = {
  link: {
    label: "Calendar link",
    detail: "Read on each sync; Oculus never writes to it",
    icon: LinkSimple,
    refresh: async (calendars, scope) => {
      if (scope === "row") await refreshLinkCalendars(calendars);
      else await syncCalendars("links");
    },
    onRemove: (calendar) => deleteCalendarLinkUrl(calendar.id),
  },
  mac: {
    label: "Mac Calendar",
    detail: "The accounts in System Settings → Internet Accounts",
    icon: AppleLogo,
    iconWeight: "fill",
    refresh: (calendars, scope) =>
      scope !== "row"
        ? syncCalendars("mac").then(raiseFirstFailure)
        : calendars.every((c) => c.role === "export")
          ? syncMacExport()
          : fetchMacCalendarRows(calendars).then(() => {}),
    onDisconnect: disconnectMacCalendars,
    disconnectNote:
      "Removes Mac calendars and their events from Oculus. macOS access stays granted — revoke it in System Settings → Privacy & Security → Calendars.",
    removableRows: false,
  },
};

/** The order groups are listed in. */
export const SOURCE_ORDER: readonly ExternalSource[] = ["link", "mac"];

/** Props of the dialog an Add calendar item opens. */
export interface AddCalendarDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * One item of the Add calendar menu. The button shows only while an item is
 * offered; an item opens its `Dialog`, or runs `onSelect` when it needs none.
 */
export interface AddCalendarItem {
  id: string;
  label: string;
  hint: string;
  icon: Icon;
  iconWeight?: IconWeight;
  /** Whether to offer it, given what is connected (the Mac item until
   *  Mac Calendar is connected for import). */
  offered?: (calendars: readonly DbExternalCalendar[]) => boolean;
  Dialog?: ComponentType<AddCalendarDialogProps>;
  onSelect?: () => Promise<void>;
}

/** Filled by the sources: "Calendar link…" and "Mac Calendar". */
export const ADD_CALENDAR_ITEMS: readonly AddCalendarItem[] = [
  {
    id: "link",
    label: "Calendar link…",
    hint: "An .ics address: a timetable, Outlook, Google",
    icon: LinkSimple,
    Dialog: AddLinkDialog,
  },
  {
    id: "mac",
    label: "Mac Calendar",
    hint: "Choose calendars from your Mac accounts",
    icon: AppleLogo,
    iconWeight: "fill",
    offered: (calendars) => isMacOS() && !isMacImportConnected(calendars),
    onSelect: async () => {
      await connectMacCalendar();
    },
  },
];
