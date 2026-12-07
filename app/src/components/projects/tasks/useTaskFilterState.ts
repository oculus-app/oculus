import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useSubjects } from "@/hooks/data/useSubjects";
import { DEFAULT_FILTER, type TaskFilter } from "./filterRules";
import { parseSubjectParam } from "./taskViews";

type SubjectRef = { id: number; code: string };

/** The Subject filter `?subject=` names: Personal, a subject's code, or Any.
 *  A subject still loading (or gone) must not briefly show another subject's
 *  work, so it names none. */
export function subjectOfParam(raw: string | null, subjects: readonly SubjectRef[]): TaskFilter["subject"] {
  const scope = parseSubjectParam(raw);
  if (scope === "personal") return "personal";
  if (scope == null) return "any";
  return subjects.find((s) => s.id === scope)?.code ?? "Unknown subject";
}

/** `params` with `?subject=` saying `subject`: `personal`, the subject's id, or absent. */
export function withSubjectParam(params: URLSearchParams, subject: TaskFilter["subject"], subjects: readonly SubjectRef[]): URLSearchParams {
  const query = new URLSearchParams(params);
  const id = subjects.find((s) => s.code === subject)?.id;
  if (subject === "personal") query.set("subject", "personal");
  else if (id != null) query.set("subject", String(id));
  else query.delete("subject");
  return query;
}

/** The Subject filter is URL state so subject navigation, history and restored tabs agree. */
export function useTaskFilterState(): [TaskFilter, (next: TaskFilter) => void] {
  const [params, setParams] = useSearchParams();
  const { subjects } = useSubjects();
  const scope = params.get("subject");
  const [picked, setPicked] = useState({ value: DEFAULT_FILTER, scope });
  const subject = subjectOfParam(scope, subjects);
  // Another subject (by navigation too) clears the projects, which were the
  // old one's, and they stay cleared when history returns to it.
  if (picked.scope !== scope) setPicked({ value: { ...picked.value, projects: [], projectNot: false }, scope });
  const filter = useMemo<TaskFilter>(() => (picked.scope === scope ? { ...picked.value, subject }
    : { ...picked.value, projects: [], projectNot: false, subject }), [picked, scope, subject]);
  const change = useCallback((next: TaskFilter) => {
    setPicked({ value: next, scope });
    if (next.subject !== filter.subject) setParams(withSubjectParam(params, next.subject, subjects), { replace: true });
  }, [params, setParams, subjects, filter.subject, scope]);
  return [filter, change];
}
