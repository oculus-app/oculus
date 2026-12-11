import { describe, expect, mock, test } from "bun:test";
import { parseHTML } from "linkedom";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CalEvent } from "@/lib/planning/calendar";
import { TooltipProvider } from "@/components/ui/tooltip";

// Placement does not require the navigation and markdown card behind a chip.
mock.module("@/components/calendar/EventPopover", () => ({
  EventPopover: ({ children }: { children: ReactNode }) => children,
}));
// The card is not mocked: a module mock outlives this file, and
// eventCardOpens.test.tsx renders the real one. Its imports need a document.
const bare = !("document" in globalThis);
const dom = parseHTML("<!doctype html><html><body></body></html>");
if (bare) Object.assign(globalThis, { window: dom.window, document: dom.document });
const { WeekView } = await import("@/components/calendar/WeekView");
const { DayView } = await import("@/components/calendar/DayView");
const { MonthView } = await import("@/components/calendar/MonthView");
const { AgendaView } = await import("@/components/calendar/AgendaView");
const { FoldedList, foldSummary } = await import("@/components/calendar/FoldedList");
const { EventRow } = await import("@/components/calendar/EventRow");
const { ClassBlock } = await import("@/components/calendar/week/ClassBlock");
if (bare) for (const key of ["window", "document"]) Reflect.deleteProperty(globalThis, key);

const day = new Date(2026, 9, 26);
const at = (hour: number, minute = 0, dayOffset = 0) =>
  new Date(2026, 9, 26 + dayOffset, hour, minute);
const colors = new Map([[1, "#5e6ad2"]]);
const event = (
  id: string,
  hour: number,
  endHour?: number,
  kind: CalEvent["kind"] = "class",
): CalEvent => ({
  id,
  title: id,
  kind,
  subjectId: 1,
  subjectCode: "COMP30026",
  start: at(hour),
  end: endHour == null ? null : at(endHour),
  allDay: false,
  location: null,
  url: null,
  description: null,
  lectureId: null,
  localId: null,
  localSource: null,
  taskId: null,
  projectId: null,
  projectName: null,
  calendarId: null,
  calendarName: null,
  calendarColor: null,
});

function week(events: CalEvent[], fullDay = false) {
  return renderToStaticMarkup(
    <TooltipProvider>
      <WeekView anchor={day} events={events} colors={colors} fullDay={fullDay} />
    </TooltipProvider>,
  );
}

function button(html: string, title: string): string {
  const found = html
    .match(/<button\b[^>]*>[\s\S]*?<\/button>/g)
    ?.find((b) => b.includes(`>${title}</span>`));
  expect(found).toBeDefined();
  return found!;
}

function occurrences(html: string, title: string) {
  return html.split(`>${title}</span>`).length - 1;
}

describe("calendar view placement", () => {
  test("overlapping classes share lanes and a touching class uses the full column", () => {
    const html = week([
      event("Class A", 9, 11),
      event("Class B", 10, 12),
      event("Class C", 12, 13),
    ]);
    expect(button(html, "Class A")).toContain("width:calc(50% - 4px)");
    expect(button(html, "Class B")).toContain("left:calc(50% + 2px)");
    expect(button(html, "Class C")).toContain("width:calc(100% - 4px)");
  });

  test("instants and all-day events sit on the grid or strip without duplicating, folding per day in the strip", () => {
    const inside = event("Midday deadline", 12, undefined, "due");
    const outside = { ...event("Late deadline", 23, undefined, "due"), start: at(23, 59) };
    const allDay = {
      ...event("All-day note", 12, undefined, "note"),
      start: at(12, 0, 1),
      allDay: true,
    };
    for (const fullDay of [false, true]) {
      const html = week([inside, outside, allDay], fullDay);
      for (const e of [inside, outside, allDay]) expect(occurrences(html, e.title)).toBe(1);
      expect(button(html, "Midday deadline")).toContain("height:18px");
      expect(button(html, "Late deadline").includes("height:18px")).toBe(fullDay);
      expect(button(html, "All-day note")).not.toContain("height:18px");
    }

    // Two strip items on the same day fold into one line showing the loudest and +1.
    const sameDayAllDay = { ...event("Same-day note", 0, undefined, "note"), allDay: true };
    const foldedHtml = week([outside, sameDayAllDay], false);
    expect(occurrences(foldedHtml, "Late deadline")).toBe(1);
    expect(occurrences(foldedHtml, "Same-day note")).toBe(0);
    expect(button(foldedHtml, "Late deadline")).toContain(">+1</span>");
  });

  test("an instant inside a class renders as a rail mark and pads the class text", () => {
    const lecture = event("Lecture", 12, 13);
    const task = event("Noon task", 12, undefined, "task");
    const html = week([lecture, task]);
    expect(button(html, "Lecture")).toContain("padding-right:28px");
    expect(html).toContain('data-instant="Noon task"');
    expect(html).toContain('data-rail="1"');
    expect(occurrences(html, "Noon task")).toBe(0);
  });

  test("a zero-length midnight class stays within the full-day grid at minimum slot height", () => {
    const last = { ...event("Midnight class", 23, 23), start: at(23, 59), end: at(23, 59) };
    const html = week([last], true);
    expect(button(html, last.title)).toContain("top:1093.5px;height:10.5px");
  });

  test("the first hour line carries no label so it never clips under the header", () => {
    const html = week([event("Morning class", 9, 10)], false);
    expect(html).not.toContain(">7am</span>");
    expect(html).toContain(">8am</span>");
  });

  test("FoldedList summarises kinds and renders every folded item", () => {
    const items = [
      { ...event("Project 2: report", 23, undefined, "due"), start: at(23, 59) },
      { ...event("Write summary", 23, undefined, "task"), start: at(23, 59), projectName: "Project 2" },
      { ...event("Check rubric", 23, undefined, "task"), start: at(23, 59) },
    ];
    expect(foldSummary(items)).toBe("1 deadline · 2 tasks");
    const html = renderToStaticMarkup(
      <FoldedList events={items} today={at(9, 0)} colors={colors} onClose={() => {}} />,
    );
    expect(html).toContain("1 deadline · 2 tasks");
    expect(html).toContain("Project 2: report");
    expect(html).toContain("Canvas deadline");
    expect(html).toContain("Write summary");
    expect(html).toContain("Project 2");
  });

  test("unmeasured month cells reserve a chip for the hidden-event list", () => {
    const events = Array.from({ length: 6 }, (_, i) => event(`Month event ${i}`, 9 + i, 10 + i));
    const html = renderToStaticMarkup(<MonthView month={day} events={events} colors={colors} />);
    expect(html).toContain("+3 more");
    for (const e of events.slice(0, 3)) expect(occurrences(html, e.title)).toBe(1);
    for (const e of events.slice(3)) expect(occurrences(html, e.title)).toBe(0);
  });

  test("month instant chips share Week's fill and bar, and fold same-minute instants", () => {
    const due = { ...event("Project 2: report", 23, undefined, "due"), start: at(23, 59) };
    const tasks = ["Q3", "Report", "Q5-8", "Transcript"].map((id) => ({
      ...event(id, 23, undefined, "task"),
      start: at(23, 59),
    }));
    const note = event("Office hours", 13, undefined, "note");
    const html = renderToStaticMarkup(
      <MonthView month={day} events={[note, ...tasks, due]} colors={colors} />,
    );
    const dueChip = button(html, "Project 2: report");
    expect(dueChip).toContain("background-color:var(--tone-fill-strong)");
    expect(dueChip).toContain("border-left-color:var(--tone-bar)");
    expect(dueChip).toContain(">+4</span>");
    expect(occurrences(html, "Q3")).toBe(0);

    const noteChip = button(html, "Office hours");
    expect(noteChip).toContain("background-color:var(--tone-fill-quiet)");
    expect(noteChip).toContain("border-left-color:var(--tone-bar)");
  });

  test("AgendaView keeps an event running across midnight and an all-day event today", () => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterday = (h: number, m = 0) =>
      new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, h, m);
    const futureToday = new Date(now.getTime() + 60 * 60_000);

    const finishedYesterday = {
      ...event("Finished yesterday", 10, 11),
      start: yesterday(10),
      end: yesterday(11),
    };
    const overnight = {
      ...event("Overnight session", 23, 1),
      start: yesterday(23),
      end: futureToday,
    };
    const allDayToday = {
      ...event("All-day today", 0, undefined, "note"),
      start: todayStart,
      allDay: true,
    };

    const html = renderToStaticMarkup(
      <AgendaView events={[finishedYesterday, overnight, allDayToday]} colors={colors} />,
    );
    expect(html).not.toContain("Finished yesterday");
    expect(html).toContain("Overnight session");
    expect(html).toContain("All-day today");
  });

  test("FoldedList keeps per-row times when a custom title is passed", () => {
    const items = [
      { ...event("Project 2: report", 23, undefined, "due"), start: at(23, 59) },
      { ...event("Write summary", 23, undefined, "task"), start: at(23, 59) },
    ];
    const html = renderToStaticMarkup(
      <FoldedList events={items} today={at(9, 0)} colors={colors} title="Friday 26 Oct" onClose={() => {}} />,
    );
    expect(html).toContain("Friday 26 Oct");
    expect(html).toContain("11:59");
  });

  test("calendar items derive tints through cal-tone, keep Week blocks text-only, and allow Day block icons", () => {
    const html = week([event("Lecture", 9, 10), event("Midday due", 12, undefined, "due")]);
    expect(html).toContain("cal-tone");
    expect(html).toContain("--tone:#5e6ad2");
    // Week blocks stay text-only (no SVG icon inside the class block button).
    expect(button(html, "Lecture")).not.toContain("<svg");

    // Day view opts into subject icons on blocks.
    const dayBlock = renderToStaticMarkup(
      <ClassBlock
        placed={{
          event: event("Day lecture", 9, 10),
          top: 0,
          height: 46,
          lane: 0,
          span: 1,
          of: 1,
          railOverText: false,
        }}
        today={at(8, 0)}
        colors={colors}
        showIcon
      />,
    );
    expect(dayBlock).toContain("cal-tone");
    expect(dayBlock).toContain("<svg");

    const rowHtml = renderToStaticMarkup(
      <EventRow event={event("Upcoming class", 14, 15)} color="#12a594" now={at(9, 0)} />,
    );
    expect(rowHtml).toContain("cal-tone");
    expect(rowHtml).toContain("--tone:#12a594");
    expect(rowHtml).toContain("COMP30026");
  });
});

describe("the Day view", () => {
  const dayView = (events: CalEvent[]) =>
    renderToStaticMarkup(
      <TooltipProvider>
        <DayView day={day} events={events} colors={colors} />
      </TooltipProvider>,
    );

  test("draws one column with no day-name row, and icons on its blocks", () => {
    const html = dayView([event("Lecture", 9, 10)]);
    expect(html.match(/data-day="/g)).toHaveLength(1);
    expect(html).not.toContain(">Mon</div>");
    expect(button(html, "Lecture")).toContain("<svg");
  });

  test("a rail chip takes its own lane with time and title instead of covering the class", () => {
    const html = dayView([event("Lecture", 12, 13), event("Noon task", 12, undefined, "task")]);
    expect(html).toContain("data-rail-lane");
    expect(button(html, "Lecture")).not.toContain("padding-right:28px");
    const chip = html.match(/<button[^>]*data-instant="Noon task"[\s\S]*?<\/button>/)![0];
    expect(chip).toContain('data-rail="1"');
    expect(chip).toContain(">Noon task</span>");
    expect(chip).toContain("12:00");
  });

  test("the side column counts the day and lists what is due with full titles", () => {
    const html = dayView([
      event("Lecture", 9, 10),
      event("A deadline with a long title that wraps", 14, undefined, "due"),
      event("Remember", 18, undefined, "note"),
    ]);
    expect(html).toContain('aria-label="This day"');
    expect(html).toContain("1 class · 1 deadline · 1 note");
    expect(html).toContain('data-side-row="A deadline with a long title that wraps"');
    expect(html).toContain("Canvas deadline");
    expect(html).toContain(">Notes</h3>");
  });

  test("an empty day says so", () => {
    const html = dayView([]);
    expect(html).toContain("Nothing on");
    expect(html).toContain("Nothing due");
  });

  test("Week's day numbers open the day when the page passes a handler", () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <WeekView anchor={day} events={[]} colors={colors} onOpenDay={() => {}} />
      </TooltipProvider>,
    );
    expect(html.match(/<button[^>]*data-open-day=/g)).toHaveLength(7);
    expect(html).toContain('data-open-day="26"');
  });
});

describe("imported calendars", () => {
  const shift = (id: string, hour: number, endHour: number, allDay = false): CalEvent => ({
    ...event(id, hour, endHour, "external"),
    subjectId: -2,
    subjectCode: "Work shifts",
    allDay,
    location: "Cafe",
    calendarId: 4,
    calendarName: "Work shifts",
    calendarColor: "amber",
  });

  test("a timed event is a dashed block in its calendar's colour, packed with classes", () => {
    const html = week([event("Lecture", 12, 13), shift("Team meeting", 12, 13)]);
    const block = button(html, "Team meeting");
    expect(block).toContain("border-dashed");
    expect(block).toContain("--tone:var(--color-tag-amber)");
    expect(block).toContain("var(--tone-fill-ext)");
    expect(block).toContain("font-normal");
    expect(block).toContain("Work shifts");
    expect(block).not.toContain("Cafe");
    expect(button(html, "Lecture")).toContain("width:calc(50% - 4px)");
  });

  test("an all-day event goes in the strip, and Day lists them under Other calendars", () => {
    const strip = week([shift("Holiday", 0, 0, true)]);
    expect(occurrences(strip, "Holiday")).toBe(1);
    expect(strip).toContain("data-instant=\"Holiday\"");
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <DayView day={day} events={[event("Lecture", 9, 10), shift("Shift", 17, 21)]} colors={colors} />
      </TooltipProvider>,
    );
    expect(html).toContain("1 class · 1 calendar event");
    expect(html).toContain(">Other calendars</h3>");
    expect(html).toContain('data-side-row="Shift"');
  });

  test("rows name the calendar, never a subject or Personal", () => {
    const row = renderToStaticMarkup(<EventRow event={shift("Shift", 17, 21)} color="var(--color-tag-amber)" now={at(9)} />);
    expect(row).toContain("Work shifts");
    expect(row).not.toContain("Personal");
    expect(foldSummary([shift("A", 9, 10), shift("B", 10, 11)])).toBe("2 calendar events");
  });
});
