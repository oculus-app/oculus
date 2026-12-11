import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { BookOpen, CalendarBlank, CheckCircle, Kanban } from "@phosphor-icons/react";
import { DidYouMean } from "@/components/ui/search/DidYouMean";
import { useNameSuggestion } from "@/hooks/find/useNameSuggestion";
import type { Suggestion } from "@/lib/search/suggest";
import { projectHref } from "@/components/projects/nav/projectHref";
import { taskHref } from "@/components/projects/nav/taskHref";
import { searchProjects, searchTasks, type ProjectHit, type TaskHit } from "@/lib/planning/projects";
import {
  dueBucket as bucketOf,
  dueText,
  DUE_BUCKETS,
  hasChoices,
  narrow,
  NO_CHOICES,
  parseDue,
  type Narrowable,
  type TypeChoices,
} from "@/lib/search/typeFilters";
import { typeOf } from "@/lib/search/typeList";
import { NavStop, NavRow } from "../NavRow";
import { useOpenItem } from "../useOpenItem";
import { ChoicePill, countedOptions, EmptyBlock, ErrorBlock, RowMeta, SkeletonRows, subjectOptions, Toolbar } from "./Parts";
import { TypeIcon } from "./TypeIcon";
import { TasksSwitch, type TaskView } from "./TasksSwitch";
import { useLoad } from "./useLoad";

const READ_LIMIT = 5000;
const DRAW_LIMIT = 300;

const TASK_STATUSES = [
  { value: "open", label: "Open" },
  { value: "done", label: "Done" },
];
const PROJECT_STATUSES = [
  { value: "active", label: "Active" },
  { value: "archived", label: "Archived" },
];

interface Item extends Narrowable {
  key: string;
  path: string;
  sub?: string;
  done: boolean;
}

async function load(): Promise<{ tasks: TaskHit[]; projects: ProjectHit[] }> {
  const [tasks, projects] = await Promise.all([searchTasks("", READ_LIMIT), searchProjects("", READ_LIMIT)]);
  return { tasks, projects };
}

/** The Task page: it opens on tasks, and a Tasks | Projects switch flips to
 *  the projects, each list with its own pills. Nothing is mixed. */
export function TaskTypeView({
  query,
  onUse,
  onSuggestion,
}: {
  query: string;
  onUse: (query: string) => void;
  onSuggestion: (s: Suggestion | null) => void;
}) {
  const type = typeOf("task");
  const { path: open } = useOpenItem();
  const { setStop } = useContext(NavStop);
  const { state, retry } = useLoad(load, "task");
  const [view, setView] = useState<TaskView>("tasks");
  const [choices, setChoices] = useState<TypeChoices>(NO_CHOICES);
  const now = useMemo(() => Date.now(), [state]);

  const lists = useMemo<Record<TaskView, Item[]>>(() => {
    if (state.status !== "ready") return { tasks: [], projects: [] };
    return {
      tasks: state.data.tasks.map((t) => ({
        key: `task:${t.id}`,
        path: taskHref(t.project_id, t),
        title: t.title,
        extra: t.project_name ?? "",
        sub: t.project_name ?? "No project",
        code: t.subject_code ?? "",
        due: parseDue(t.due_at),
        status: t.done_at ? "done" : "open",
        done: !!t.done_at,
      })),
      projects: state.data.projects.map((p) => ({
        key: `project:${p.id}`,
        path: projectHref(p),
        title: p.name,
        code: p.subject_code ?? "",
        due: parseDue(p.due_at),
        status: p.status,
        done: p.status === "archived",
      })),
    };
  }, [state]);

  const items = lists[view];
  const shown = useMemo(() => narrow(items, query, choices, now), [items, query, choices, now]);
  useEffect(() => setStop(0), [query, choices, view, setStop]);
  const names = useMemo(() => items.map((i) => `${i.title} ${i.extra ?? ""} ${i.code}`), [items]);
  const hasResultsFor = useCallback((q: string) => narrow(items, q, choices, now).length > 0, [items, choices, now]);
  const suggestion = useNameSuggestion(items.length > 0 && shown.length === 0 ? query.trim() : "", names, hasResultsFor, onSuggestion);

  function switchTo(next: TaskView) {
    // Each list has its own pills, so a choice does not carry over.
    setChoices(NO_CHOICES);
    setView(next);
  }

  if (state.status === "loading") return <SkeletonRows label="Reading tasks" />;
  if (state.status === "error") {
    return <ErrorBlock title="Could not read tasks and projects." message={state.message} onRetry={retry} />;
  }

  const filtered = hasChoices(choices);
  const noun = view === "tasks" ? "tasks" : "projects";
  const set = (key: keyof TypeChoices) => (next: Set<string>) => setChoices((c) => ({ ...c, [key]: next }));

  return (
    <>
      <div className="mt-2.5 px-1">
        <TasksSwitch
          value={view}
          onChange={switchTo}
          counts={{ tasks: lists.tasks.length, projects: lists.projects.length }}
        />
      </div>
      <div role="tabpanel" aria-label={view === "tasks" ? "Tasks" : "Projects"}>
        <Toolbar count={shown.length === items.length ? `${shown.length} ${noun}` : `${shown.length} of ${items.length} ${noun}`}>
          <ChoicePill
            name="Subject"
            noun="subjects"
            icon={<BookOpen size={12} />}
            options={subjectOptions(items.map((i) => i.code))}
            chosen={choices.subjects}
            onChange={set("subjects")}
          />
          <ChoicePill
            name="Due"
            noun="dates"
            icon={<CalendarBlank size={12} />}
            options={countedOptions(DUE_BUCKETS, items.map((i) => bucketOf(i.due, now)))}
            chosen={choices.due}
            onChange={set("due")}
          />
          <ChoicePill
            name="Status"
            noun="statuses"
            icon={<CheckCircle size={12} />}
            options={countedOptions(view === "tasks" ? TASK_STATUSES : PROJECT_STATUSES, items.map((i) => i.status))}
            chosen={choices.status}
            onChange={set("status")}
          />
        </Toolbar>

        {items.length === 0 ? (
          view === "tasks" ? (
            <EmptyBlock title={type.empty.title} hint={type.empty.hint} />
          ) : (
            <EmptyBlock title="No projects yet." hint="A project you create is listed here." />
          )
        ) : shown.length === 0 ? (
          <>
            {suggestion && (
              <div className="mt-2">
                <DidYouMean suggestion={suggestion} onUse={onUse} hint="tab" />
              </div>
            )}
            <EmptyBlock
              title={`No ${noun} match.`}
              hint={filtered ? "Filters are narrowing this." : `Nothing is called “${query.trim()}”.`}
              action={filtered ? { label: "Clear filters", run: () => setChoices(NO_CHOICES) } : undefined}
            />
          </>
        ) : (
          <div className="mt-2" role="group" aria-label={view === "tasks" ? "Tasks" : "Projects"}>
            {shown.slice(0, DRAW_LIMIT).map((it, i) => {
              const due = it.due ? dueText(it.due, now) : null;
              return (
                <NavRow
                  key={it.key}
                  index={i}
                  href={it.path}
                  lead={view === "tasks" ? <TypeIcon type={type} /> : <Kanban size={16} className="text-reference-project" />}
                  title={<span className={it.done && view === "tasks" ? "text-muted-foreground line-through" : undefined}>{it.title}</span>}
                  sub={it.sub}
                  meta={
                    <RowMeta
                      chip={
                        it.done
                          ? { text: view === "tasks" ? "Done" : "Archived", tone: view === "tasks" ? "ok" : "plain" }
                          : due && due.tone !== "plain"
                            ? { text: due.tone === "bad" ? "Overdue" : "Due soon", tone: due.tone }
                            : null
                      }
                      code={it.code}
                      text={due ? due.text : "No date"}
                    />
                  }
                  onOpen={(newTab) => open(it.path, newTab)}
                />
              );
            })}
            {shown.length > DRAW_LIMIT && (
              <p className="px-2.5 py-3 text-center text-[11.5px] text-ink-700">
                Showing the first {DRAW_LIMIT} of {shown.length}. Type to narrow.
              </p>
            )}
          </div>
        )}
      </div>
    </>
  );
}
