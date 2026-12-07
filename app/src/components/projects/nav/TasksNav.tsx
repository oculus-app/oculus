import { useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Kanban, ListChecks } from "@phosphor-icons/react";
import { NewTaskButton } from "@/components/projects/nav/NewTaskButton";
import { TagsGroup } from "@/components/projects/nav/TagsGroup";
import { TasksNavRow } from "@/components/projects/nav/TasksNavRow";
import { useCreateTask } from "@/components/projects/nav/useCreateTask";
import { parseSubjectParam, parseTagParam, tasksHref } from "@/components/projects/tasks/taskViews";
import { ResizeHandle } from "@/components/ui/layout/ResizeHandle";
import { SIDE_NAV_FOLDS, SideNav, SideNavHeading } from "@/components/ui/layout/SideNav";
import { useTaskList } from "@/hooks/data/useTaskList";
import { useTaskTags } from "@/hooks/data/useTaskTags";
import type { useSideNavPanel } from "@/hooks/ui/useSideNavPanel";
import { cn } from "@/lib/utils";

/**
 * The Tasks section's nav column: New task, All tasks, Projects and the tag
 * registry. Tag and subject scope are URL state on `/tasks`, and every link
 * keeps the subject, so ⌘-click and tab restore carry both. ⌘⌥B folds it.
 */
export function TasksNav({ panel }: { panel: ReturnType<typeof useSideNavPanel> }) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { tasks, projects } = useTaskList("all");
  const { tags } = useTaskTags();
  const create = useCreateTask();
  const { collapsed } = panel;

  const onTasks = pathname === "/tasks";
  const params = new URLSearchParams(search);
  // Off the Tasks page nothing is selected, and a link starts clean.
  const tag = onTasks ? parseTagParam(params.get("tag")) : null;
  const subject = onTasks ? parseSubjectParam(params.get("subject")) : null;

  const counts = useMemo(() => {
    const byTag = new Map<number, number>();
    for (const t of tasks) {
      if (typeof subject === "number" && t.project_subject_id !== subject) continue;
      if (subject === "personal" && t.project_subject_id != null) continue;
      for (const id of t.tag_ids) byTag.set(id, (byTag.get(id) ?? 0) + 1);
    }
    return byTag;
  }, [tasks, subject]);

  return (
    <>
      <SideNav
        aria-label="Tasks"
        width={panel.width}
        collapsed={collapsed}
        animate={panel.animate}
        header={
          <>
            <SideNavHeading icon={ListChecks}>Tasks</SideNavHeading>
            <div className={cn("px-2 pb-2", SIDE_NAV_FOLDS)}>
              <NewTaskButton projects={projects} onCreate={create} align="start" variant="nav" className="w-full" />
            </div>
          </>
        }
      >
        <div className="flex flex-col gap-0.5">
          <TasksNavRow to={tasksHref(null, subject)} active={onTasks && tag == null} icon={ListChecks} label="All tasks" />
          <TasksNavRow
            to="/projects"
            active={pathname === "/projects" || pathname.startsWith("/projects/")}
            icon={Kanban}
            label="Projects"
          />
        </div>

        <TagsGroup
          tags={tags}
          counts={counts}
          selected={tag}
          subject={subject}
          onDeleted={(id) => {
            if (id === tag) navigate(tasksHref(null, subject), { replace: true });
          }}
        />
      </SideNav>
      {/* On the seam: negative margins cost no layout width. */}
      {!collapsed && (
        <ResizeHandle
          onMouseDown={panel.onMouseDown}
          dragging={panel.dragging}
          label="Resize Tasks sidebar"
          className="-mx-0.5"
        />
      )}
    </>
  );
}
