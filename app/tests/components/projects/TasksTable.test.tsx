import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { TasksTable } from "@/components/projects/lists/TasksTable";
import { DEFAULT_DISPLAY, type TasksDisplay } from "@/components/projects/display/settings";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { DbTaskWithProject } from "@/lib/planning/projects";
import { NO_PROJECTS, tag, task } from "./fixtures";

const actions = { onMove: () => {}, onTags: () => {}, onDue: () => {}, onRefile: () => {}, onCreateTag: async (name: string) => tag(1, name) };

function render(tasks: DbTaskWithProject[], all: DbTaskWithProject[], display: Partial<TasksDisplay> = {}, onAdd?: () => void) {
  return renderToStaticMarkup(
    <TooltipProvider>
      <MemoryRouter>
        <TasksTable tasks={tasks} allTasks={all} projects={[]} projectById={NO_PROJECTS} tags={[]} tagById={new Map()}
          display={{ ...DEFAULT_DISPLAY, ...display }} onSort={() => {}} empty="Nothing" actions={actions}
          onAdd={onAdd} bandsKey="test-bands" />
      </MemoryRouter>
    </TooltipProvider>,
  );
}

const parent = task({ id: 900, title: "Parent", column_id: "doing" });
const child = task({ id: 901, parent_id: 900, title: "Visible child", column_id: "todo" });
const done = task({ id: 902, parent_id: 900, title: "Hidden completed child", done_at: "2026-10-01 00:00:00", column_id: "done" });

test("status edits live beside the name and progress includes hidden completed subtasks", () => {
  const html = render([parent, child], [parent, child, done]);
  expect(html).toContain('aria-label="Change status"');
  expect(html).not.toContain('aria-label="Sort by Status"');
  expect(html).toContain('stroke-dasharray="50 100"');
  expect(html).toContain("Visible child");
  expect(html).not.toContain("Hidden completed child");
});

test("grouped by status, a subtask in another band sits under its parent repeated as context", () => {
  const html = render([parent, child], [parent, child, done]);
  const doing = html.indexOf('aria-label="In progress"');
  const todo = html.indexOf('aria-label="Todo"');
  expect(doing).toBeGreaterThan(-1);
  expect(todo).toBeGreaterThan(doing);
  // In Todo: the parent's faded context row (one glyph, no status button), then the child.
  const inTodo = html.slice(todo);
  expect(inTodo).toContain("opacity-45");
  expect(inTodo.indexOf(">Parent<")).toBeLessThan(inTodo.indexOf(">Visible child<"));
  expect(inTodo.match(/aria-label="Change status"/g)).toHaveLength(1);
  // The band counts only the child.
  expect(inTodo).toMatch(/tabular-nums">1</);
  // In In progress: the parent's own row, with nothing nested under it, and its ring as a plain mark.
  const inDoing = html.slice(doing, todo);
  expect(inDoing).toContain(">Parent<");
  expect(inDoing).not.toContain("Visible child");
  expect(inDoing).not.toContain("collapse subtasks");
});

test("a parent sharing its child's band folds it from the ring; flat drops the nesting", () => {
  const sameBand = { ...child, column_id: "doing" };
  const nested = render([parent, sameBand], [parent, sameBand, done]);
  expect(nested).toContain('aria-label="1 of 2 subtasks complete; collapse subtasks"');
  expect(nested).toContain("before:border-l");
  const flat = render([parent, sameBand], [parent, sameBand, done], { subtasks: "flat" });
  expect(flat).not.toContain("collapse subtasks");
  expect(flat).not.toContain("before:border-l");
});

test("an empty cell is a button whose placeholder waits for hover", () => {
  const html = render([parent], [parent], { group: "none" });
  expect(html).toContain("+ Tag");
  expect(html).toContain("Set due");
  expect(html).toContain("No project");
  expect(html).toContain("invisible");
  expect(html).not.toContain("<section");
});

test("bands carry + only when a task can be added with their value", () => {
  const withAdd = render([parent], [parent], {}, () => {});
  expect(withAdd).toContain('aria-label="New task in In progress"');
  expect(render([parent], [parent])).not.toContain("New task in");
  const bySubject = render([parent], [parent], { group: "subject" }, () => {});
  expect(bySubject).toContain('aria-label="No project"');
  expect(bySubject).not.toContain("New task in");
});

test("Done starts folded; empty groups show only when asked", () => {
  const finished = task({ id: 903, title: "Finished", column_id: "done", done_at: "2026-10-01 00:00:00" });
  const html = render([finished], [finished]);
  expect(html).toMatch(/aria-expanded="false"[^>]*>(?:(?!<\/button>).)*Done/);
  expect(html).not.toContain('aria-label="Planning"');
  expect(render([finished], [finished], { showEmptyGroups: true })).toContain('aria-label="Planning"');
});
