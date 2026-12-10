/** Home's path: where + and ⌘T open, and where the last closed tab and a
 *  fresh side panel land. */
export const HOME = "/";

/** A stored path as it is now named: the old new-tab page's `/new` is Home. */
export function currentPath(path: string): string {
  return path === "/new" || path.startsWith("/new?") || path.startsWith("/new#") ? HOME : path;
}
