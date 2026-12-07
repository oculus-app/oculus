import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { FolderSimpleDashed } from "@phosphor-icons/react";
import { PropertyMenu, type PropertyMenuPlacement } from "@/components/ui/picker/PropertyMenu";
import type { PickerItem } from "@/components/ui/picker/usePickerList";
import { getSubjects } from "@/lib/db";
import { displayCode } from "@/lib/format/format";
import type { DbProject } from "@/lib/planning/projects";
import { ProjectIcon } from "../icons/ProjectIcon";

/** A subject as the Project picker names and orders its sections. */
export interface PickerSubject {
  id: number;
  code: string;
  name: string;
}

/** The "No project" row's id; every other row's is the project id. */
export const NO_PROJECT = "none";
export const ARCHIVED_SECTION = "Archived";
const PERSONAL = "Personal";

/**
 * Project picker rows: "No project", then the live projects of the current
 * project's subject, then the other subjects' in `subjects` order (unknown
 * ones by code) and Personal last, each under its subject's code; archived
 * projects in one `ARCHIVED_SECTION` at the end, hinted with their subject's
 * code. A project matches its subject's code and name too.
 */
export function projectItems(
  projects: readonly DbProject[],
  subjects: readonly PickerSubject[],
  currentId: number | null,
): PickerItem[] {
  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  const rank = new Map(subjects.map((s, i) => [s.id, i]));
  const keyOf = (p: DbProject) => (p.subject_id != null && p.subject_code ? p.subject_id : null);
  const current = currentId == null ? undefined : projects.find((p) => p.id === currentId);
  const own = current && current.status !== "archived" ? keyOf(current) : undefined;

  const item = (p: DbProject, section: string): PickerItem => {
    const subject = p.subject_id == null ? undefined : subjectById.get(p.subject_id);
    const code = subject?.code ?? p.subject_code;
    return {
      id: String(p.id),
      label: p.name,
      icon: <ProjectIcon project={p} size={14} />,
      // A section names the subject; Archived mixes them, so its rows say theirs.
      hint: section === ARCHIVED_SECTION && code ? displayCode(code) : undefined,
      keywords: code ? [code, ...(subject ? [subject.name] : [])] : [PERSONAL],
      section,
    };
  };

  const groups = new Map<number | null, DbProject[]>();
  for (const p of projects) {
    if (p.status === "archived") continue;
    const key = keyOf(p);
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const order = (key: number | null): [number, number | string] => {
    if (key === own) return [0, 0];
    if (key == null) return [3, 0];
    if (rank.has(key)) return [1, rank.get(key)!];
    return [2, groups.get(key)![0].subject_code ?? ""];
  };
  const keys = [...groups.keys()].sort((a, b) => {
    const [ra, sa] = order(a), [rb, sb] = order(b);
    return ra - rb || (sa < sb ? -1 : sa > sb ? 1 : 0);
  });

  const items: PickerItem[] = [{ id: NO_PROJECT, label: "No project", icon: <FolderSimpleDashed size={14} className="text-muted-foreground" /> }];
  for (const key of keys) {
    const members = groups.get(key)!;
    const code = key == null ? null : (subjectById.get(key)?.code ?? members[0].subject_code);
    const section = code ? displayCode(code) : PERSONAL;
    for (const p of members) items.push(item(p, section));
  }
  for (const p of projects) if (p.status === "archived") items.push(item(p, ARCHIVED_SECTION));
  return items;
}

/**
 * The Project picker (`⇧P`): where a task lives, `children` being the
 * trigger. Picking closes and calls `onPick` (`null` is No project); the
 * current value only closes. Subject names load while it is open, for search.
 * `undefined` checks nothing: several tasks in different projects.
 */
export function ProjectPicker({
  projects,
  value,
  onPick,
  placeholder = "Move to project…",
  footer,
  children,
  ...placement
}: {
  /** Archived ones included (`status: "all"`). */
  projects: DbProject[];
  /** `null` is unfiled; `undefined` is a mix. */
  value: number | null | undefined;
  onPick: (projectId: number | null) => void;
  placeholder?: string;
  footer?: ReactNode;
  /** The trigger; optional when `open` is controlled. */
  children?: ReactElement;
} & PropertyMenuPlacement) {
  const [own, setOwn] = useState(false);
  const open = placement.open ?? own;
  const [subjects, setSubjects] = useState<PickerSubject[]>([]);
  const loaded = subjects.length > 0;

  useEffect(() => {
    if (!open || loaded) return;
    let live = true;
    getSubjects()
      .then((rows) => {
        if (live) setSubjects(rows.map(({ id, code, name }) => ({ id, code, name })));
      })
      .catch((e) => console.error("read subjects failed", e));
    return () => {
      live = false;
    };
  }, [open, loaded]);

  return (
    <PropertyMenu
      {...placement}
      onOpenChange={(next) => {
        setOwn(next);
        placement.onOpenChange?.(next);
      }}
      trigger={children}
      placeholder={placeholder}
      label="Projects"
      shortcut="⇧P"
      foldable={[ARCHIVED_SECTION]}
      footer={footer}
      items={projectItems(projects, subjects, value ?? null)}
      value={value === undefined ? null : value === null ? NO_PROJECT : String(value)}
      onPick={(id) => onPick(id === NO_PROJECT ? null : Number(id))}
    />
  );
}
