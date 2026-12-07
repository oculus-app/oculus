import { useMemo, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ArrowLeft } from "@phosphor-icons/react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useDockPage } from "@/components/projects/dock/useDockPage";
import type { DockPage } from "@/lib/planning/dockContext";
import { projectHref } from "@/components/projects/nav/projectHref";
import { taskHref } from "@/components/projects/nav/taskHref";
import { TaskFiles } from "@/components/projects/task/TaskFiles";
import { TaskHeader, TaskMenu } from "@/components/projects/task/TaskHeader";
import { PaneCornerAction } from "@/components/tabs/PaneHeader";
import { useTabId } from "@/components/tabs/TabContext";
import { useTabInfo } from "@/components/tabs/tabInfo";
import { TaskMeta } from "@/components/projects/task/TaskMeta";
import { TaskProperties, type PropertiesLayout } from "@/components/projects/task/TaskProperties";
import { useTaskTags } from "@/hooks/data/useTaskTags";
import { cn } from "@/lib/utils";
import { usePaneBack } from "@/stores/shell/tabStore";
import { Subtasks } from "./task/Subtasks";
import { TaskBody } from "./task/TaskBody";
import { TaskTitle } from "./task/TaskTitle";
import { useTaskMutations } from "./task/useTaskMutations";
import { useTaskPageData } from "./task/useTaskPageData";

/**
 * One task as a page of its own: title, its properties, an editable
 * description, its subtasks as rows and its related files. The properties
 * are a right column once the pane is 44rem wide and a pill row above the
 * body below that: the same `TaskProperties` in two layouts, switched by a
 * container query on the pane, never the window. It reads
 * the whole project, because a status only means something against the
 * project's own columns and `moveTask` needs a column id from it.
 *
 * Two routes, one page: a filed task is `/projects/:projectId/tasks/:taskId`,
 * an unfiled one (no project at all) is `/tasks/:taskId`. `project` is
 * therefore nullable and the board is read through `boardOf`, which gives the
 * default four columns when there is none. The store holds one open project's
 * tasks, so the unfiled half reads its rows through `useTaskList` instead.
 *
 * The Project pill is a picker over `refileTask`, and a refile re-navigates to
 * the task's new href, since that href is built from the project.
 */
export default function TaskPage() {
  const navigate = useNavigate();
  const paneId = useTabId();
  const { canBack, backPath } = usePaneBack(paneId);
  const infoOf = useTabInfo();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const { filed, id, tid, project, projects, ready, task, parent, children, nodes } =
    useTaskPageData();
  const { patch, patchTask, move, refile, createTask, deleteTask } = useTaskMutations(task, nodes);
  const tags = useTaskTags();

  const dockPage = useMemo<DockPage | null>(
    () =>
      task && (!filed || project)
        ? {
            kind: "task",
            task: { id: task.id, title: task.title },
            project: project
              ? { id: project.id, name: project.name, subjectCode: project.subject_code, subjectId: project.subject_id }
              : null,
            parent: parent ? { id: parent.id, title: parent.title } : null,
          }
        : null,
    [task, filed, project, parent],
  );
  useDockPage(dockPage);

  if (!Number.isFinite(tid) || (filed && !Number.isFinite(id))) {
    return <Navigate to={filed ? "/projects" : "/tasks"} replace />;
  }

  if ((filed && !project) || !task) {
    const back = project ? projectHref(project) : filed ? "/projects" : "/tasks";
    return (
      <div className="flex h-full items-center justify-center px-6">
        {ready ? (
          <p className="text-xs text-muted-foreground">
            That task is gone.{" "}
            <Link to={back} className="text-brand hover:underline">
              {project ? "Back to the project" : filed ? "Back to Projects" : "Back to Tasks"}
            </Link>
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">Loading…</p>
        )}
      </div>
    );
  }

  // Subtasks are one level deep, so a subtask has none of its own.
  const isSubtask = task.parent_id != null;
  const backTitle = backPath ? infoOf(backPath).title : "";
  const backLabel = canBack
    ? backTitle && backTitle !== "Oculus"
      ? `Back to ${backTitle}`
      : "Back"
    : null;

  const properties = (layout: PropertiesLayout) => (
    <TaskProperties
      layout={layout}
      task={task}
      project={project}
      projects={projects}
      tags={tags}
      onMove={(columnId) => move(task.id, columnId)}
      onRefile={refile}
      onPatch={patch}
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <TaskHeader task={task} project={project} parent={parent} />

      <div className="@container/task-page relative min-h-0 flex-1">
        <div className="page-scroll">
          <div className="flex min-h-full">
            <div className={cn("min-w-0 flex-1 px-6 pb-16 @min-[44rem]/task-page:pr-8", backLabel ? "pt-5" : "pt-8")}>
              <div className="mx-auto max-w-3xl">
                {backLabel && (
                  <button
                    type="button"
                    onClick={() => navigate(-1)}
                    className="mb-2.5 -ml-1.5 inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-xs text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    <ArrowLeft size={13} className="shrink-0" />
                    <span className="truncate">{backLabel}</span>
                  </button>
                )}
                <TaskTitle task={task} onRename={(title) => patch({ title })} />

                {parent && (
                  <p className="mt-1.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="shrink-0">Subtask of</span>
                    <Link
                      to={taskHref(task.project_id, parent)}
                      className="min-w-0 truncate text-foreground hover:underline"
                    >
                      {parent.title}
                    </Link>
                  </p>
                )}

                <div className="@min-[44rem]/task-page:hidden">{properties("pills")}</div>

                {/* Keyed by task so another task starts fresh. Siblings never share a
                    key: a shared one makes React drop an old sibling from the tree
                    without unmounting it, leaving its editor on the page. */}
                <TaskBody
                  key={`body-${task.id}`}
                  task={task}
                  project={project}
                  onSave={(body) => patch({ body })}
                />

                {!isSubtask && (
                  <Subtasks
                    project={project}
                    items={children}
                    onMove={(item, columnId) => move(item.id, columnId)}
                    onDue={(item, dueAt) => patchTask(item.id, { dueAt })}
                    onAdd={(title) =>
                      // In the parent's project, even when that is none.
                      createTask({ projectId: task.project_id, parentId: task.id, title }).catch((e) =>
                        console.error("create subtask failed", e),
                      )
                    }
                  />
                )}

                <TaskFiles key={`files-${task.id}`} taskId={task.id} />

                <TaskMeta task={task} />
              </div>
            </div>
            <aside className="hidden w-[252px] shrink-0 border-l border-border-subtle @min-[44rem]/task-page:block">
              <div className="sticky top-0 px-2.5 pt-[18px] pb-6">{properties("column")}</div>
            </aside>
          </div>
        </div>
        <PaneCornerAction><TaskMenu onDelete={() => setConfirmDelete(true)} /></PaneCornerAction>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onCancel={() => setConfirmDelete(false)}
        title="Delete this task?"
        description={
          <>
            “{task.title}” will be removed{project ? ` from ${project.name}` : ""}
            {children.length > 0
              ? `, and so will its ${children.length} ${
                  children.length === 1 ? "subtask" : "subtasks"
                }.`
              : "."}{" "}
            This cannot be undone.
          </>
        }
        confirmLabel="Delete"
        onConfirm={() => {
          setConfirmDelete(false);
          deleteTask(task.id)
            .then(() => navigate(project ? projectHref(project) : "/tasks"))
            .catch((e) => console.error("delete task failed", e));
        }}
      />
    </div>
  );
}
