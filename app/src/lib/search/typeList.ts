/**
 * The Search tab's Types mode as data: the nine types, their groups and routes
 * (`/search/types/<id>`). Labels, plurals and icons come from the palette's
 * kinds (`filters.ts`), so a type reads the same in both
 * (`app/src/pages/search/types/`).
 */
import { kindOf, matchesAll, type Kind } from "./filters";
import { searchModeHref } from "./searchTab";

export type TypeId =
  | "assignment"
  | "announcement"
  | "quiz"
  | "page"
  | "note"
  | "upload"
  | "whiteboard"
  | "notebook"
  | "task";

export interface SearchType {
  id: TypeId;
  kind: Kind;
  /** What the row says it holds; Task also holds projects. */
  description: string;
  group: "courses" | "yours";
  /** The empty list's two lines. */
  empty: { title: string; hint: string };
}

const ENTRIES: [TypeId, SearchType["group"], string | null, SearchType["empty"]][] = [
  ["assignment", "courses", null, { title: "No assignments yet.", hint: "Sync adds your assignments from Canvas." }],
  ["announcement", "courses", null, { title: "No announcements yet.", hint: "Sync adds your announcements from Canvas." }],
  ["quiz", "courses", null, { title: "No quizzes yet.", hint: "Sync adds your quizzes from Canvas." }],
  ["page", "courses", null, { title: "No pages yet.", hint: "Sync adds your Canvas pages." }],
  ["note", "yours", null, { title: "No notes yet.", hint: "A note you write in Oculus is listed here." }],
  ["upload", "yours", null, { title: "No uploads yet.", hint: "A file you add to a subject is listed here." }],
  ["whiteboard", "yours", null, { title: "No whiteboards yet.", hint: "A whiteboard you draw is listed here." }],
  ["notebook", "yours", null, { title: "No notebooks yet.", hint: "A notebook you create is listed here." }],
  ["task", "yours", "Tasks and projects", { title: "No tasks yet.", hint: "A task you add to a project is listed here." }],
];

export const SEARCH_TYPES: readonly SearchType[] = ENTRIES.map(([id, group, description, empty]) => {
  const kind = kindOf(id);
  return { id, kind, description: description ?? kind.description, group, empty };
});

export const TYPE_GROUPS: readonly { id: SearchType["group"]; title: string }[] = [
  { id: "courses", title: "From your courses" },
  { id: "yours", title: "Yours" },
];

export function typeOf(id: TypeId): SearchType {
  return SEARCH_TYPES.find((t) => t.id === id)!;
}

export function typeHref(id: TypeId): string {
  return `${searchModeHref("types")}/${id}`;
}

/** The type a path names, or null for the Types list (an unknown one too). */
export function searchTypeOf(pathname: string): TypeId | null {
  const [, , mode, name] = pathname.split("/");
  if (mode !== "types") return null;
  return SEARCH_TYPES.find((t) => t.id === name)?.id ?? null;
}

/** The breadcrumb's leaf: Task stays singular because it holds two lists. */
export function typeCrumb(t: SearchType): string {
  if (t.id === "task") return t.kind.label;
  return t.kind.plural.charAt(0).toUpperCase() + t.kind.plural.slice(1);
}

export function typePlaceholder(t: SearchType): string {
  return `Search ${t.kind.plural}…`;
}

/** The types a typed word narrows to, by name and by what they hold. */
export function matchTypes(query: string): SearchType[] {
  return SEARCH_TYPES.filter((t) => matchesAll(`${t.kind.label} ${t.kind.plural} ${t.description}`, query));
}

/** Whether a type's rows carry a due date and a status in their Markdown
 *  header (`**Due:**`, `**Status:**`), which the list reads. */
export function hasDueHeaders(id: TypeId): boolean {
  return id === "assignment" || id === "quiz";
}
