import { useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { CalendarBlank, Circle, Cube, Tag } from "@phosphor-icons/react";
import { KeyCap } from "@/components/ui/KeyCap";
import { PropertyButton } from "@/components/ui/picker/PropertyButton";
import { PropertyMenu, type PropertyMenuPlacement } from "@/components/ui/picker/PropertyMenu";
import { useTagCounts } from "@/hooks/data/useTagCounts";
import type { DbProject, DbTaskTag, DbTaskWithProject } from "@/lib/planning/projects";
import { statusItems } from "../board/StatusPill";
import { DatePicker } from "../fields/DatePicker";
import { ProjectPicker } from "../nav/ProjectPicker";
import { tagItems } from "../tags/TagPicker";
import { columnVariant } from "../tasks/columnVariant";
import { TaskGlyph } from "../tasks/TaskMarks";
import type { TaskActions } from "../tasks/useTaskActions";
import { planDue, planRefile, planStatus, sharedValue, skipLine, statusChoices, tagMarks, tagWrites } from "./bulkEdit";

/**
 * The selection bar's four pickers: the same `PropertyMenu`s a row opens,
 * fed the whole selection (`bulkEdit.ts` decides what each task gets). Each
 * hands its writes to `run`, which reports a failure or the tasks skipped.
 */

type Task = DbTaskWithProject;

export interface BulkPickerProps {
  tasks: Task[];
  placement: PropertyMenuPlacement;
  /** "↵ set for 3 tasks". */
  footer: ReactNode;
  /** Starts the writes; `skipped` is the bar's line for the tasks passed over. */
  run: (write: () => Promise<void>, skipped?: string) => void;
  actions: TaskActions;
}

/** A bar button: icon, a label the narrow bar drops, and its key. */
function BarButton({ icon, label, shortcut, ...rest }: ComponentProps<"button"> & { icon: ReactNode; label: string; shortcut: string }) {
  return (
    <PropertyButton
      {...rest}
      aria-label={label}
      icon={icon}
      className="h-[30px] shrink-0 gap-1.5 rounded-full px-2.5 text-[13px] text-foreground @max-[34rem]/task-table:gap-0"
    >
      <span className="flex items-center gap-1.5">
        <span className="@max-[34rem]/task-table:hidden">{label}</span>
        <KeyCap className="@max-[40rem]/task-table:hidden">{shortcut}</KeyCap>
      </span>
    </PropertyButton>
  );
}

const ICON = "text-muted-foreground";

export function BulkStatus({ tasks, placement, footer, run, actions, projectById }: BulkPickerProps & {
  projectById: Map<number, DbProject>;
}) {
  const choices = useMemo(() => statusChoices(tasks, projectById), [tasks, projectById]);
  const variant = choices.value ? columnVariant(choices.columns, choices.value) : null;
  return (
    <PropertyMenu
      {...placement}
      trigger={
        <BarButton
          label="Status"
          shortcut="S"
          icon={variant ? <TaskGlyph variant={variant} size={14} /> : <Circle size={14} className={ICON} />}
        />
      }
      placeholder="Change status…"
      label="Statuses"
      shortcut="S"
      numbered
      footer={footer}
      items={statusItems(choices.columns)}
      value={choices.value}
      onPick={(id) => {
        const plan = planStatus(tasks, projectById, id, choices.sameBoard);
        run(() => actions.moveAll(plan.writes), plan.skipped.length ? skipLine("status", plan.skipped.length) : undefined);
      }}
    />
  );
}

export function BulkTags({ tasks, placement, footer, run, actions, tags }: BulkPickerProps & { tags: DbTaskTag[] }) {
  const [own, setOwn] = useState(false);
  const counts = useTagCounts(placement.open ?? own);
  // Each task's tags as this picker last asked for them, until the list
  // re-reads: a second toggle builds on the first instead of undoing it.
  const [asked, setAsked] = useState<ReadonlyMap<number, number[]>>(new Map());
  const writing = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const stored = tasks.map((t) => `${t.id}:${t.tag_ids.join(",")}`).join("|");
  useEffect(() => {
    if (writing.current === 0) setAsked(new Map());
  }, [stored]);
  const current = useMemo(() => tasks.map((t) => (asked.has(t.id) ? { ...t, tag_ids: asked.get(t.id)! } : t)), [tasks, asked]);
  const marks = useMemo(() => tagMarks(current), [current]);
  const toggle = (tagId: number, on: boolean) => {
    const writes = tagWrites(current, tagId, on);
    if (writes.length === 0) return;
    setAsked((prev) => new Map([...prev, ...writes.map((w) => [w.task.id, w.tagIds] as const)]));
    writing.current++;
    // One batch at a time, in the order asked, so the last toggle is the last write.
    const done = queue.current.then(() => actions.tagAll(writes));
    queue.current = done.then(
      () => void writing.current--,
      () => {
        // What failed is unknown here; fall back to what the list holds.
        writing.current--;
        setAsked(new Map());
      },
    );
    run(() => done);
  };
  return (
    <PropertyMenu
      {...placement}
      onOpenChange={(next) => {
        setOwn(next);
        placement.onOpenChange?.(next);
      }}
      trigger={<BarButton label="Tags" shortcut="L" icon={<Tag size={14} className={ICON} />} />}
      placeholder="Change tags…"
      label="Tags"
      shortcut="L"
      emptyText="No tags yet. Type a name to create one."
      footer={footer}
      items={tagItems(tags, counts)}
      value={marks.all}
      mixed={marks.some}
      onToggle={(id, on) => toggle(Number(id), on)}
      onCreate={async (name) => toggle((await actions.onCreateTag(name)).id, true)}
    />
  );
}

export function BulkProject({ tasks, placement, footer, run, actions, projects }: BulkPickerProps & { projects: DbProject[] }) {
  // A sub-task goes where its parent goes; a selection of only sub-tasks has nothing to refile.
  const onlySubtasks = tasks.every((t) => t.parent_id != null);
  const button = (
    <BarButton
      label="Project"
      shortcut="⇧P"
      icon={<Cube size={14} className={ICON} />}
      disabled={onlySubtasks}
      title={onlySubtasks ? "Sub-tasks live in their parent's project" : undefined}
    />
  );
  if (onlySubtasks) return button;
  return (
    <ProjectPicker
      {...placement}
      projects={projects}
      value={sharedValue(tasks.filter((t) => t.parent_id == null), (t) => t.project_id)}
      footer={footer}
      onPick={(projectId) => {
        const plan = planRefile(tasks, projectId);
        run(() => actions.refileAll(plan.writes, projectId), plan.skipped.length ? skipLine("project", plan.skipped.length) : undefined);
      }}
    >
      {button}
    </ProjectPicker>
  );
}

export function BulkDue({ tasks, placement, footer, run, actions }: BulkPickerProps) {
  return (
    <DatePicker
      {...placement}
      kind="due"
      value={sharedValue(tasks, (t) => t.due_at) ?? null}
      // A start every task shares greys the picks it refuses; mixed starts are checked per task.
      other={sharedValue(tasks, (t) => t.starts_at) ?? null}
      footer={footer}
      onCommit={(dueAt) => {
        const plan = planDue(tasks, dueAt);
        run(() => actions.dueAll(plan.writes, dueAt), plan.skipped.length ? skipLine("due", plan.skipped.length) : undefined);
      }}
      trigger={<BarButton label="Due" shortcut="⇧D" icon={<CalendarBlank size={14} className={ICON} />} />}
    />
  );
}
