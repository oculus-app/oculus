import { revealPreview } from "@/lib/files/preview";

export const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** The markdown this embed stands for; a path with a space needs `<…>`. */
export function sourceOf(path: string, alt?: string): string {
  const target = /[\s()<>]/.test(path) ? `<${path}>` : path;
  return `![${(alt ?? "").replace(/[[\]]/g, "\\$&")}](${target})`;
}

/** The page's file selected in Finder (Explorer on Windows): the one way an
 *  embed leaves the app; it never opens the file in another app. */
export function revealEmbed(path: string) {
  revealPreview({ kind: "library", path }).catch(console.error);
}
