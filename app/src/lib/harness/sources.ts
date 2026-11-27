import type { ChatSources, SourceRef, SourceSetting } from "./types";

/** A chat that has picked nothing: the whole subject, nothing named. */
export const NO_SOURCES: ChatSources = { setting: "subject", items: [] };

/** One saved source's identity: a file by its id, a folder by its path. */
export function sourceKey(source: SourceRef): string {
  return source.fileId != null ? `file:${source.fileId}` : `folder:${source.path}`;
}

/** `items` without `source` when it is listed, else with it added last. */
export function toggleSource(items: SourceRef[], source: SourceRef): SourceRef[] {
  const key = sourceKey(source);
  const rest = items.filter((item) => sourceKey(item) !== key);
  if (rest.length < items.length) return rest;
  // Only what is saved: a picker's row carries more than that.
  const { fileId, path } = source;
  return [...items, fileId != null ? { fileId, path } : { path }];
}

export function isChatSources(value: unknown): value is ChatSources {
  const held = value as ChatSources | null;
  return (
    !!held &&
    typeof held === "object" &&
    (held.setting === "subject" || held.setting === "focus" || held.setting === "only") &&
    Array.isArray(held.items) &&
    held.items.every(
      (s) => !!s && typeof s.path === "string" && (s.fileId === undefined || typeof s.fileId === "number"),
    )
  );
}

export const SOURCE_SETTINGS: readonly SourceSetting[] = ["subject", "focus", "only"];

/** A setting as its menu row says it; `code` is the chat's subject, null in
 *  General. */
export function sourceChoice(setting: SourceSetting, code: string | null): { label: string; line: string } {
  if (setting === "subject")
    return code
      ? { label: "Whole subject", line: `Use everything in ${code}` }
      : { label: "Whole library", line: "Use everything in the library" };
  if (setting === "focus")
    return { label: "Focus on these", line: `Read these first, then the ${code ? "subject" : "library"}` };
  return { label: "Only these", line: "Ask before going further" };
}

/** The composer button's words. */
export function sourceLabel({ setting, items }: ChatSources, general: boolean): string {
  if (setting === "subject") return general ? "Whole library" : "Whole subject";
  return `${setting === "focus" ? "Focus" : "Only"} · ${items.length}`;
}

/** The line under the list, null on the whole subject. `usable` counts the
 *  listed sources a run would name: none of them sends nothing. */
export function sourceNote({ setting, items }: ChatSources, usable: number, general: boolean): string | null {
  if (setting === "subject") return null;
  const rest = general ? "library" : "subject";
  if (!items.length) return `Nothing added yet, so the whole ${rest} is used.`;
  if (!usable) return `Nothing here can be used, so the whole ${rest} is used.`;
  return setting === "only" ? "The agent is told to use only these." : "The agent is told to read these first.";
}
