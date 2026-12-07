import { Link } from "react-router-dom";
import { InlineAdd } from "@/components/projects/fields/InlineAdd";
import { taskHref } from "@/components/projects/nav/taskHref";
import { TaskDatePill } from "@/components/projects/task/TaskDatePill";
import { TaskStatusMenu } from "@/components/projects/task/TaskStatusMenu";
import { subtaskProgress } from "@/components/projects/task/taskFormat";
import { columnVariant } from "@/components/projects/tasks/columnVariant";
import { SubtaskProgressIndicator } from "@/components/projects/tasks/SubtaskProgressIndicator";
import { AgentMark, TaskGlyph } from "@/components/projects/tasks/TaskMarks";
import { boardOf, type DbProject, type DbProjectTask } from "@/lib/planning/projects";
import { cn } from "@/lib/utils";

/**
 * A task's subtasks as a bordered list of 36px rows: a status glyph opening
 * that subtask's Status picker (a `moveTask`), the title linking to its page,
 * the agent mark and its due date's picker; then Add subtask. The heading
 * carries the progress ring once there is a subtask; before that only the add
 * row shows.
 */
export function Subtasks({
  project,
  items,
  onMove,
  onDue,
  onAdd,
}: {
  /** `null` on an unfiled task, whose board is `boardOf`'s default four. */
  project: DbProject | null;
  /** The subtasks (not `children`, which is JSX's). */
  items: DbProjectTask[];
  onMove: (item: DbProjectTask, columnId: string) => void;
  onDue: (item: DbProjectTask, dueAt: string | null) => void;
  onAdd: (title: string) => void;
}) {
  const board = boardOf(project);
  // `createTask` files a subtask in its parent's column.
  const add = (inList: boolean) => (
    <InlineAdd
      label="Add subtask"
      placeholder="One piece of this"
      onAdd={onAdd}
      className={cn("gap-2 text-sm", inList && "h-9 rounded-none px-3.5")}
      inputClassName={cn("text-sm", inList && "h-9 rounded-none border-0 bg-transparent px-3.5")}
    />
  );

  if (items.length === 0) {
    return <section aria-label="Subtasks" className="mt-6 -mx-2.5">{add(false)}</section>;
  }

  return (
    <section aria-label="Subtasks" className="mt-7">
      <h2 className="mb-2 flex items-center gap-2 text-[13px] font-semibold tracking-tight text-foreground">
        Subtasks
        <SubtaskProgressIndicator progress={subtaskProgress(items)} />
      </h2>
      <ul className="overflow-hidden rounded-[10px] border border-border-subtle">
        {items.map((item) => {
          const done = item.done_at != null;
          return (
            <li key={item.id} className="flex h-9 items-center gap-2 border-b border-border-subtle pr-1.5 pl-2">
              <TaskStatusMenu
                project={project}
                columnId={item.column_id}
                onPick={(columnId) => onMove(item, columnId)}
                trigger={
                  <button
                    type="button"
                    aria-label={`Status of ${item.title}`}
                    className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md outline-none transition-colors hover:bg-surface focus-visible:bg-surface data-[state=open]:bg-surface"
                  >
                    <TaskGlyph variant={columnVariant(board, item.column_id)} size={15} />
                  </button>
                }
              />
              <Link
                to={taskHref(item.project_id, item)}
                className="flex h-full min-w-0 flex-1 items-center gap-2 text-sm outline-none hover:underline focus-visible:underline"
              >
                <span className={cn("min-w-0 truncate", done ? "text-muted-foreground line-through" : "text-foreground")}>
                  {item.title}
                </span>
                <AgentMark source={item.source} />
              </Link>
              <TaskDatePill task={item} kind="due" quiet align="end" onCommit={(dueAt) => onDue(item, dueAt)} />
            </li>
          );
        })}
        <li>{add(true)}</li>
      </ul>
    </section>
  );
}
