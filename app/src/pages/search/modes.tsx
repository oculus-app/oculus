import { BookOpen, NavigationArrow, Quotes, Tag, type Icon } from "@phosphor-icons/react";
import type { SearchMode } from "@/lib/search/searchTab";
import { SEARCH_TYPES } from "@/lib/search/typeList";

/** What each mode row says. */
export const MODE_INFO: Record<SearchMode, { icon: Icon; description: string; placeholder: string }> = {
  types: {
    icon: Tag,
    description: "Assignments, announcements, notes, tasks and more, by name",
    placeholder: "Search by name, or pick a type…",
  },
  subjects: {
    icon: BookOpen,
    description: "Jump to a subject’s Overview",
    placeholder: "Filter by code or name…",
  },
  goto: {
    icon: NavigationArrow,
    description: "A page of the app, by name or by what it does",
    placeholder: "Find a page of the app…",
  },
  content: {
    icon: Quotes,
    description: "The exact words in slides, lectures and Ed, in every subject",
    placeholder: "Search the words in slides, lectures and Ed…",
  },
};

/** The Types page lists nine kinds. */
export const TYPE_COUNT = SEARCH_TYPES.length;
/** Course content searches four sources: slides, lectures, Ed Discussion, Ed Lessons. */
export const SOURCE_COUNT = 4;
