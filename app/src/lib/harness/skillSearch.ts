import { invoke } from "@tauri-apps/api/core";

/**
 * Searching skills.sh from Add skill's link field. Rust asks
 * `skills.sh/api/search` with the typed text and nothing else; the endpoint
 * is undocumented, so any failure or unexpected shape is "Search is
 * unavailable." and the link field keeps working. A picked result goes
 * through the same fetch and review as a pasted link.
 */
export interface SkillSearchResult {
  name: string;
  /** `owner/repo`. */
  source: string;
  installs: number | null;
  /** The skills.sh link that picking it fetches, as if pasted. */
  url: string;
}

export function harnessSkillsSearch(query: string): Promise<{ results: SkillSearchResult[] }> {
  return invoke<{ results: SkillSearchResult[] }>("harness_skills_search", { query });
}

export const SKILLS_SH = "https://skills.sh";

/** How long typing must pause before a search goes out. */
export const SEARCH_PAUSE_MS = 300;

/**
 * The text to search skills.sh for, or null when the field holds something
 * else: a link or an `npx skills add` line (anything with a `/`, a URL, a
 * command) keeps the paste path and sends nothing, and under two characters
 * is too short to ask about.
 */
export function searchQuery(text: string): string | null {
  const t = text.trim().replace(/\s+/g, " ");
  if (t.length < 2) return null;
  if (t.includes("/") || /^[a-z][a-z0-9+.-]*:/i.test(t) || /\.(com|sh|io|dev)\b/i.test(t)) return null;
  if (/^(npx|bunx|pnpm|yarn|npm)\b/i.test(t)) return null;
  return t;
}

/** "812 installs", "12.4K installs", "1.2M installs"; "1 install". */
export function installCount(n: number): string {
  const word = n === 1 ? "install" : "installs";
  if (n < 1000) return `${n} ${word}`;
  const [v, unit] = n < 1_000_000 ? [n / 1000, "K"] : [n / 1_000_000, "M"];
  const text = v < 100 ? v.toFixed(1).replace(/\.0$/, "") : String(Math.round(v));
  return `${text}${unit} ${word}`;
}
