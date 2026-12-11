import { useRef } from "react";
import { Link } from "react-router-dom";
import {
  ArrowSquareOut,
  Kanban,
  MapPin,
  PencilLine,
  PencilSimple,
  Play,
  Trash,
} from "@phosphor-icons/react";
import { CompactMd } from "@/components/markdown/MdComponents";
import {
  CALENDAR_UPDATED_EVENT,
  findAssignmentFile,
  fmtEventTime,
  isCanvasDeadline,
  type CalEvent,
} from "@/lib/planning/calendar";
import { PERSONAL_COLOR } from "@/lib/ui/iconPreferences";
import { EventSubjectIcon } from "@/components/calendar/EventSubjectIcon";
import { deleteLocalEvent } from "@/lib/db";
import { editEvent } from "@/stores/planning/eventEditorStore";
import { projectHref } from "@/components/projects/nav/projectHref";
import { displayLocale } from "@/lib/format/locale";
import { useScrollFade } from "@/hooks/ui/useScrollFade";
import { openLinkOut } from "@/lib/files/canvasLinks";
import { openKnown } from "@/lib/files/openFile";

/** Where an event card's links open: "beside" the page (Calendar), or "here",
 *  for Home, which opens nothing beside itself — a synced page in its own pane
 *  and a web page as a new tab in front. ⌘-click is a new tab either way. */
export type EventOpens = "beside" | "here";

const KIND_LABEL: Record<CalEvent["kind"], string> = {
  class: "Class",
  due: "Due",
  lecture: "Recording",
  note: "Note",
  task: "Task",
  external: "Imported",
};

/**
 * What an event card says and offers, inside whichever popover holds it
 * (`EventPopover`, or a folded list's drill-in). Only local events get Edit
 * and Remove: a Canvas row would be written straight back by the next sync, a
 * task is edited on its board, which the card links to, and an imported event
 * belongs to its own calendar, which the card names. `onClose` closes the
 * holding popover before anything opens: two stacked focus traps leave the
 * page unclickable.
 */
export function EventCard({
  event,
  onClose,
  opens = "beside",
}: {
  event: CalEvent;
  onClose: () => void;
  opens?: EventOpens;
}) {
  const here = opens === "here";
  const localId = event.localId;
  const external = event.kind === "external";
  const deadline = isCanvasDeadline(event);
  const project =
    event.projectId != null && event.projectName != null
      ? { id: event.projectId, name: event.projectName }
      : null;
  /** The page reloads off the same signal a sync raises. */
  const remove = () => {
    if (localId == null) return;
    void deleteLocalEvent(localId)
      .then(() => window.dispatchEvent(new CustomEvent(CALENDAR_UPDATED_EVENT)))
      .catch(console.error);
  };
  /** The dialog lives once in `AppLayout`; the `CalEvent` carries everything
   *  its form needs. */
  const edit = () => {
    onClose();
    editEvent(event);
  };
  /** A deadline's synced page in Oculus, or its Canvas page in the app when
   *  the subject has none yet. ⌘-click: a tab of its own. */
  const openAssignment = async (newTab: boolean) => {
    onClose();
    const file = await findAssignmentFile(event).catch(() => null);
    if (file) openKnown(file.relative_path, file, { newTab, here });
    else if (event.url) await openLinkOut(event.url, newTab || here);
  };

  return (
    <>
      <div className="px-3.5 pt-3 pb-2.5">
        <div className="mb-1 flex items-center gap-1.5">
          <EventSubjectIcon event={event} size={12} personalStyle={{ color: PERSONAL_COLOR }} />
          <span className="text-[11px] font-medium text-muted-foreground">{event.subjectCode}</span>
          <span className="text-[11px] text-muted-foreground/60">· {KIND_LABEL[event.kind]}</span>
        </div>

        <p className="text-[13px] font-medium leading-snug text-foreground">{event.title}</p>

        <p className="mt-1 text-[11px] text-muted-foreground">
          {event.start.toLocaleDateString(displayLocale, {
            weekday: "long",
            day: "numeric",
            month: "long",
          })}
          {" · "}
          {fmtEventTime(event)}
        </p>

        {event.location && (
          <p className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
            <MapPin size={11} className="shrink-0" />
            {event.location}
          </p>
        )}
      </div>

      {event.description && (
        <EventDescription text={event.description} newTab={here} onClose={onClose} />
      )}

      {(event.url || event.lectureId || project || localId != null || external || deadline) && (
        <div className="flex items-center gap-3 border-t border-border-subtle px-3.5 py-2">
          {external && (
            <span className="min-w-0 truncate text-[11px] text-muted-foreground/70">
              From {event.calendarName}; change it there
            </span>
          )}
          {localId != null && (
            <>
              <span className="text-[11px] text-muted-foreground/70">
                {event.localSource === "manual"
                  ? "Added by you"
                  : event.localSource === "calendar"
                    ? "Added in Calendar"
                    : "Added in Oculus"}
              </span>
              <button
                type="button"
                onClick={edit}
                className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground"
              >
                <PencilSimple size={11} /> Edit
              </button>
              <button
                type="button"
                onClick={remove}
                className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-destructive"
              >
                <Trash size={11} /> Remove
              </button>
            </>
          )}
          {project && (
            <Link
              to={projectHref(project)}
              onClick={onClose}
              className="inline-flex min-w-0 items-center gap-1.5 text-[11px] text-brand hover:underline"
            >
              <Kanban size={11} className="shrink-0" />
              <span className="truncate">{project.name}</span>
            </Link>
          )}
          {event.lectureId && (
            <Link
              to={`/subjects/${event.subjectId}/lecture?id=${encodeURIComponent(
                event.lectureId,
              )}&t=${encodeURIComponent(event.title)}`}
              onClick={onClose}
              className="inline-flex items-center gap-1.5 text-[11px] text-brand hover:underline"
            >
              <Play size={11} weight="fill" /> Open recording
            </Link>
          )}
          {deadline ? (
            <button
              type="button"
              onClick={(e) => void openAssignment(e.metaKey)}
              className="inline-flex items-center gap-1.5 text-[11px] text-brand hover:underline"
            >
              <PencilLine size={11} /> Open assignment
            </button>
          ) : (
            event.url && (
              <button
                type="button"
                onClick={(e) => {
                  onClose();
                  void openLinkOut(event.url!, e.metaKey || here);
                }}
                className="inline-flex items-center gap-1.5 text-[11px] text-brand hover:underline"
              >
                <ArrowSquareOut size={11} /> {external ? "Open link" : "Open in Canvas"}
              </button>
            )
          )}
        </div>
      )}
    </>
  );
}

/** The description's scroller, its edges faded while more text is behind
 *  them. Its own component so the ref exists when the card mounts. `newTab`
 *  (Home) makes its web links open as a tab and close the card. */
function EventDescription({
  text,
  newTab,
  onClose,
}: {
  text: string;
  newTab: boolean;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollFade(ref);
  // The border sits outside the mask, or the top fade would erase it.
  return (
    <div className="border-t border-border-subtle">
      <div
        ref={ref}
        className="max-h-52 overflow-y-auto px-3.5 py-2.5 text-muted-foreground"
        data-web-links={newTab ? "new-tab" : undefined}
        onClick={(e) => {
          if (newTab && (e.target as HTMLElement).closest?.('a[href^="http"]')) onClose();
        }}
      >
        {/* `!` because `.md-compact` is unlayered and outranks utilities. */}
        <CompactMd text={text} className="text-xs! [&_p]:my-1!" />
      </div>
    </div>
  );
}
