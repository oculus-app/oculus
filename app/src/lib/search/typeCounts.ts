import { countFilesByCategory } from "@/lib/db";
import { countTasks } from "@/lib/planning/projects";
import { SEARCH_TYPES, type TypeId } from "./typeList";

/** What each row of the Types page counts: the files of its category, and for
 *  Task the tasks (the page's first list). */
export async function loadTypeCounts(): Promise<Record<TypeId, number>> {
  const [files, tasks] = await Promise.all([countFilesByCategory(), countTasks()]);
  const counts = {} as Record<TypeId, number>;
  for (const t of SEARCH_TYPES) counts[t.id] = t.id === "task" ? tasks : (files[t.kind.category ?? ""] ?? 0);
  return counts;
}
