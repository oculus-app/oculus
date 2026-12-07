import type { ComponentType } from "react";
import { AppleLogo, LinkSimple, type Icon, type IconWeight } from "@phosphor-icons/react";
import type { DbExternalCalendar, ExternalSource } from "@/lib/db";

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
  refresh?: (calendars: DbExternalCalendar[]) => Promise<void>;
  /** Clean up what the source keeps outside the table before a row goes. */
  onRemove?: (calendar: DbExternalCalendar) => Promise<void>;
}

export const CALENDAR_SOURCES: Record<ExternalSource, CalendarSourceSpec> = {
  link: {
    label: "Calendar link",
    detail: "Read on each sync; Oculus never writes to it",
    icon: LinkSimple,
  },
  mac: {
    label: "Mac Calendar",
    detail: "The accounts in System Settings → Internet Accounts",
    icon: AppleLogo,
    iconWeight: "fill",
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
  /** Whether to offer it, given what is connected (the Mac item once only). */
  offered?: (calendars: readonly DbExternalCalendar[]) => boolean;
  Dialog?: ComponentType<AddCalendarDialogProps>;
  onSelect?: () => Promise<void>;
}

/** Filled by the sources: "Calendar link…" and "Mac Calendar…". */
export const ADD_CALENDAR_ITEMS: readonly AddCalendarItem[] = [];
