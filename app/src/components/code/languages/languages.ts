import { codeLanguage } from "@/components/documents/editor/syntax/codeLanguages";
import { LANGUAGE_MARKS, type LanguageMark, type MarkKey } from "./marks";

/**
 * Code languages as every code header names them: the composer's block
 * header and its picker, a sent message's code block and a note's fence
 * header. The grammar and the guess for untagged code are
 * `syntax/codeLanguages.ts`'s; this adds the picker's list and each
 * language's mark (`marks/`).
 */

/** A language the picker offers: the fence tag a pick writes and its name. */
export interface PickerLanguage {
  tag: string;
  label: string;
  /** Other words a search finds it by. */
  keywords: readonly string[];
}

export const PLAIN_LABEL = "Plain text";

export const PICKER_LANGUAGES: readonly PickerLanguage[] = [
  { tag: "", label: PLAIN_LABEL, keywords: ["text", "none", "plain"] },
  { tag: "python", label: "Python", keywords: ["py"] },
  { tag: "r", label: "R", keywords: ["rscript"] },
  { tag: "matlab", label: "MATLAB", keywords: ["octave", "m"] },
  { tag: "java", label: "Java", keywords: [] },
  { tag: "c", label: "C", keywords: [] },
  { tag: "cpp", label: "C++", keywords: ["cpp", "cxx"] },
  { tag: "csharp", label: "C#", keywords: ["cs", "dotnet"] },
  { tag: "javascript", label: "JavaScript", keywords: ["js", "node"] },
  { tag: "typescript", label: "TypeScript", keywords: ["ts"] },
  { tag: "sql", label: "SQL", keywords: ["database", "query"] },
  { tag: "haskell", label: "Haskell", keywords: ["hs"] },
  { tag: "rust", label: "Rust", keywords: ["rs"] },
  { tag: "go", label: "Go", keywords: ["golang"] },
  { tag: "bash", label: "Shell", keywords: ["bash", "sh", "zsh", "terminal"] },
  { tag: "html", label: "HTML", keywords: [] },
  { tag: "css", label: "CSS", keywords: [] },
  { tag: "json", label: "JSON", keywords: [] },
  { tag: "yaml", label: "YAML", keywords: ["yml"] },
  { tag: "markdown", label: "Markdown", keywords: ["md"] },
  { tag: "kotlin", label: "Kotlin", keywords: ["kt"] },
  { tag: "swift", label: "Swift", keywords: [] },
  { tag: "ruby", label: "Ruby", keywords: ["rb"] },
  { tag: "php", label: "PHP", keywords: [] },
  { tag: "scala", label: "Scala", keywords: [] },
  { tag: "julia", label: "Julia", keywords: ["jl"] },
  { tag: "dart", label: "Dart", keywords: ["flutter"] },
  { tag: "fsharp", label: "F#", keywords: ["fs"] },
  { tag: "latex", label: "LaTeX", keywords: ["tex"] },
  { tag: "dockerfile", label: "Dockerfile", keywords: ["docker"] },
  { tag: "toml", label: "TOML", keywords: [] },
];

/** Marks by a language's name or tag, lower-cased. */
const MARK_BY_NAME: Record<string, MarkKey> = {
  python: "python",
  r: "r",
  matlab: "matlab",
  java: "java",
  c: "c",
  "c++": "cpp",
  cpp: "cpp",
  "c#": "csharp",
  javascript: "javascript",
  jsx: "javascript",
  typescript: "typescript",
  tsx: "typescript",
  sql: "sql",
  mysql: "sql",
  postgresql: "sql",
  sqlite: "sql",
  plsql: "sql",
  haskell: "haskell",
  rust: "rust",
  go: "go",
  shell: "shell",
  bash: "shell",
  html: "html",
  css: "css",
  json: "json",
  kotlin: "kotlin",
  swift: "swift",
  ruby: "ruby",
  php: "php",
  scala: "scala",
  julia: "julia",
  yaml: "yaml",
  markdown: "markdown",
  dart: "dart",
  "f#": "fsharp",
  latex: "latex",
  octave: "octave",
  dockerfile: "docker",
  toml: "toml",
};

/** A language's mark, by its name or tag; null for one with none. */
export function markFor(name: string): LanguageMark | null {
  const key = MARK_BY_NAME[name.trim().toLowerCase()];
  return key ? LANGUAGE_MARKS[key] : null;
}

const PLAIN_TAGS = /^(text|plain|plaintext|txt)$/i;

/** A fence's language as its header shows it. */
export interface ResolvedLanguage {
  /** The fence's own tag, empty when untagged. */
  tag: string;
  label: string;
  /** Untagged, and named by the guess. */
  auto: boolean;
  mark: LanguageMark | null;
}

/** The language of a fence with info string `info` holding `code`. */
export function resolveLanguage(info: string, code: string): ResolvedLanguage {
  const tag = /\S*/.exec(info.trim())![0];
  const lang = PLAIN_TAGS.test(tag) ? null : codeLanguage(info, code);
  const label = lang?.label ?? (tag && !PLAIN_TAGS.test(tag) ? tag : PLAIN_LABEL);
  return { tag, label, auto: lang?.auto ?? false, mark: markFor(label) ?? markFor(tag) };
}

/** Whether the picker's `entry` is what `current` names. */
export function isCurrent(entry: PickerLanguage, current: ResolvedLanguage): boolean {
  if (current.auto || !current.tag) return entry.tag === "";
  return entry.label === current.label || entry.tag === current.tag.toLowerCase();
}

/** The picker's languages a search for `query` finds, in list order. */
export function searchLanguages(query: string): PickerLanguage[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...PICKER_LANGUAGES];
  return PICKER_LANGUAGES.filter(
    (l) => l.label.toLowerCase().includes(q) || l.tag.includes(q) || l.keywords.some((k) => k.startsWith(q)),
  );
}
