import { BookOpen, CheckSquare, Kanban, UploadSimple, VideoCamera, type Icon as PhosphorIcon } from "@phosphor-icons/react";
import { categoryIconFor } from "../files/fileTypes";
import { displayCode, displayName } from "../format/format";
import type { Subject } from "../db";

/** What `type:` narrows to. A kind with a `category` is files of that
 *  `files.category` (`category_of` in `app/src-tauri/src/library/layout/category.rs`). */
export type KindId =
  | "subject"
  | "file"
  | "assignment"
  | "announcement"
  | "quiz"
  | "discussion"
  | "lesson"
  | "page"
  | "note"
  | "upload"
  | "whiteboard"
  | "notebook"
  | "lecture"
  | "project"
  | "task";

export interface Kind {
  id: KindId;
  label: string;
  /** For the field's placeholder: "Search lectures…". */
  plural: string;
  description: string;
  icon: PhosphorIcon;
  category?: string;
  /** Other values `type:` takes, e.g. the category's own name. */
  aliases?: string[];
}

/** The icon the file's subject tab uses (`categoryIconFor`). */
function categoryIcon(category: string): PhosphorIcon {
  return categoryIconFor({ category, filename: "" });
}

const KINDS: Kind[] = [
  { id: "subject", label: "Subject", plural: "subjects", description: "A subject's home", icon: BookOpen },
  { id: "file", label: "File", plural: "files", description: "Anything in the library", icon: categoryIcon("file") },
  { id: "assignment", label: "Assignment", plural: "assignments", description: "Canvas assignments", icon: categoryIcon("assignment"), category: "assignment" },
  { id: "announcement", label: "Announcement", plural: "announcements", description: "Canvas announcements", icon: categoryIcon("announcement"), category: "announcement" },
  { id: "quiz", label: "Quiz", plural: "quizzes", description: "Canvas quizzes", icon: categoryIcon("quiz"), category: "quiz" },
  { id: "discussion", label: "Discussion", plural: "discussions", description: "Ed threads", icon: categoryIcon("ed"), category: "ed", aliases: ["ed"] },
  { id: "lesson", label: "Lesson", plural: "lessons", description: "Ed lessons", icon: categoryIcon("lessons"), category: "lessons", aliases: ["lessons"] },
  { id: "page", label: "Page", plural: "pages", description: "Canvas pages", icon: categoryIcon("page"), category: "page" },
  { id: "note", label: "Note", plural: "notes", description: "Your own documents", icon: categoryIcon("document"), category: "document", aliases: ["document"] },
  { id: "upload", label: "Upload", plural: "uploads", description: "Files you added", icon: UploadSimple, category: "upload" },
  { id: "whiteboard", label: "Whiteboard", plural: "whiteboards", description: "Your whiteboards", icon: categoryIcon("whiteboard"), category: "whiteboard", aliases: ["drawing"] },
  { id: "notebook", label: "Notebook", plural: "notebooks", description: "Your notebooks", icon: categoryIcon("notebook"), category: "notebook" },
  { id: "lecture", label: "Lecture", plural: "lectures", description: "Lecture recordings", icon: VideoCamera },
  { id: "project", label: "Project", plural: "projects", description: "Your projects", icon: Kanban },
  { id: "task", label: "Task", plural: "tasks", description: "Tasks in your projects", icon: CheckSquare },
];

export function kindOf(id: KindId): Kind {
  return KINDS.find((k) => k.id === id)!;
}

/** Narrows a search; at most one per key. */
export type SearchFilter =
  | { key: "in"; subject: Subject }
  | { key: "type"; kind: KindId };

export type FilterKey = SearchFilter["key"];

/** Every typed word, in any order — the same rule the SQL side applies. */
export function matchesAll(haystack: string, query: string): boolean {
  const hay = haystack.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

/** Display name, plus the code with and without the term suffix. */
export function subjectHaystack(s: Subject): string {
  return `${displayName(s.name, s.code)} ${s.code} ${displayCode(s.code)}`;
}

export function currentFirst(subjects: Subject[]): Subject[] {
  return [...subjects].sort((a, b) => Number(b.is_current) - Number(a.is_current));
}
