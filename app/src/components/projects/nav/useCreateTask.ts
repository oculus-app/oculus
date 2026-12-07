import { useCallback } from "react";
import { useProjectsStore } from "@/stores/planning/projectsStore";
import type { CreateTaskInput } from "@/lib/planning/projects";

/** `NewTaskButton`'s `onCreate`: files a task under a project or none, with a
 *  band's column, tags or due date when one adds it. The list refreshes on
 *  `PROJECTS_UPDATED_EVENT`, not here. */
export function useCreateTask() {
  const createTask = useProjectsStore((s) => s.createTask);
  return useCallback(
    (projectId: number | null, title: string, preset?: Pick<CreateTaskInput, "columnId" | "tagIds" | "dueAt">) => {
      // No `columnId`: `createTask` uses the destination's first column.
      createTask({ ...preset, projectId, title }).catch((e) => console.error("create task failed", e));
    },
    [createTask],
  );
}
