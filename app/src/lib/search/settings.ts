import {
  CalendarDots,
  FilePdf,
  Globe,
  GraduationCap,
  Info,
  Graph,
  HardDrives,
  Lightning,
  NotePencil,
  PaintBrush,
  PuzzlePiece,
  ShareNetwork,
  Robot,
  SpeakerHigh,
  Timer,
  Translate,
  Waveform,
  type Icon,
} from "@phosphor-icons/react";

import { OpencodeIcon } from "@/components/icons/OpencodeIcon";
import { JOBS } from "@/lib/db";
import { isMac } from "@/lib/platform";

/**
 * The Settings pages and what its search finds on them. The nav
 * (`app/src/components/settings/SettingsNav.tsx`) draws the pages; a result
 * jumps to its `Section` (`app/src/components/settings/shared/section.tsx`). Titles are
 * the on-screen text, so a search lands where it reads.
 */

export type SettingsPageId =
  | "canvas"
  | "calendars"
  | "appearance"
  | "browser"
  | "device-sharing"
  | "storage"
  | "about"
  | "agents"
  | "instructions"
  | "skills"
  | "opencode"
  | "translation"
  | "jobs"
  | "parsing"
  | "embeddings"
  | "transcription"
  | "narration"
  | "word-timing";

export interface SettingsPage {
  /** Route segment under `/settings`. */
  id: SettingsPageId;
  label: string;
  icon: Icon;
  group: (typeof SETTINGS_GROUPS)[number];
  /** The page fills the content area and scrolls its own table, instead of
   *  sitting in the layout's centred scroller (`SettingsLayout`). */
  fullBleed?: boolean;
}

export const SETTINGS_GROUPS = ["General", "AI", "Library", "Studio"] as const;

/** In nav order within each group. */
export const SETTINGS_PAGES: readonly SettingsPage[] = [
  { id: "canvas", label: "Canvas", icon: GraduationCap, group: "General" },
  { id: "calendars", label: "Calendars", icon: CalendarDots, group: "General" },
  { id: "appearance", label: "Appearance", icon: PaintBrush, group: "General" },
  { id: "browser", label: "Browser", icon: Globe, group: "General" },
  { id: "device-sharing", label: "Device sharing", icon: ShareNetwork, group: "General" },
  { id: "storage", label: "Storage", icon: HardDrives, group: "General" },
  { id: "about", label: "About & Licenses", icon: Info, group: "General" },
  { id: "agents", label: "Agents", icon: Robot, group: "AI" },
  { id: "instructions", label: "Instructions", icon: NotePencil, group: "AI" },
  { id: "skills", label: "Skills and MCP", icon: PuzzlePiece, group: "AI", fullBleed: true },
  { id: "opencode", label: "opencode", icon: OpencodeIcon, group: "AI", fullBleed: true },
  { id: "translation", label: "Translation", icon: Translate, group: "AI" },
  { id: "jobs", label: "Jobs", icon: Lightning, group: "AI" },
  { id: "parsing", label: "Parsing", icon: FilePdf, group: "Library" },
  { id: "embeddings", label: "Embeddings", icon: Graph, group: "Library" },
  { id: "transcription", label: "Transcription", icon: Waveform, group: "Library" },
  { id: "narration", label: "Narration", icon: SpeakerHigh, group: "Studio" },
  { id: "word-timing", label: "Word timing", icon: Timer, group: "Studio" },
];

const PAGE_BY_ID = new Map(SETTINGS_PAGES.map((p) => [p.id, p]));

export function settingsPage(id: SettingsPageId): SettingsPage {
  return PAGE_BY_ID.get(id)!;
}

export interface SettingsEntry {
  page: SettingsPageId;
  /** A page label, a section title or a row label, as shown. */
  title: string;
  /** The `Section` title to scroll to; none lands at the page's top. */
  section?: string;
  keywords?: readonly string[];
}

/** Router `state` for a jump; the layout scrolls to `section` once it renders. */
export interface SettingsJump {
  section: string | null;
}

type Row = readonly [title: string, keywords?: readonly string[]];

function page(id: SettingsPageId, keywords?: readonly string[]): SettingsEntry {
  return { page: id, title: settingsPage(id).label, keywords };
}

/** Rows inside `section`, without an entry for the section itself. */
function rows(id: SettingsPageId, section: string, list: readonly Row[]): SettingsEntry[] {
  return list.map(([title, keywords]) => ({ page: id, title, section, keywords }));
}

/** A section's own entry, then its rows. */
function section(
  id: SettingsPageId,
  title: string,
  keywords: readonly string[],
  list: readonly Row[] = [],
): SettingsEntry[] {
  return [{ page: id, title, section: title, keywords }, ...rows(id, title, list)];
}

// A section titled like its page is covered by the page's entry.
export const SETTINGS_ENTRIES: readonly SettingsEntry[] = [
  page("canvas", ["sign in", "login", "session", "authenticate", "connect", "disconnect"]),
  ...rows("canvas", "Canvas", [
    ["Canvas address", ["university", "url", "school", "institution"]],
    ...(__INTERNAL_OKTA__
      ? ([["Sign in without the browser", ["okta", "password", "keychain", "authenticator"]]] as const)
      : []),
  ]),
  ...section("canvas", "Setup", ["onboarding", "first run", "welcome"], [
    ["Run setup again", ["onboarding", "start over"]],
  ]),

  page("calendars", ["calendar", "sync", "import", "export", "ics", "ical", "webcal", "subscribe", "link", "timetable", "google calendar", "outlook", "icloud", "shifts", "agent"]),

  page("appearance"),
  ...rows("appearance", "Appearance", [
    ["Mode", ["theme", "dark mode", "light mode", "system"]],
    ["Light theme", ["theme", "colour scheme", "color scheme", "palette"]],
    ["Dark theme", ["theme", "colour scheme", "color scheme", "palette", "oled", "black"]],
    ["Accent colour", ["accent color", "colour", "color", "brand", "highlight"]],
    ...(isMac
      ? [["Window frame", ["glass", "translucent", "transparent", "vibrancy", "frosted", "blur"]] satisfies Row]
      : []),
    ["Code font", ["monospace", "font", "typeface", "terminal", "code"]],
  ]),

  page("browser"),
  ...rows("browser", "Browser", [
    ["Search engine", ["web search"]],
    ["Open links in", ["default browser"]],
  ]),
  ...section("browser", "History", ["clear history", "visited"]),

  page("device-sharing", ["share", "ipad", "phone", "tablet", "pencil", "qr code", "link", "network", "lan", "vpn", "companion"]),
  ...section("device-sharing", "Active shares", ["shared whiteboards", "shared notebooks", "devices", "connected", "addresses"], [
    ["Stop all", ["stop sharing", "revoke", "end sharing"]],
  ]),

  page("storage", ["disk", "space", "videos"]),
  ...rows("storage", "Storage", [["Largest files"]]),
  ...section("storage", "Start over", ["reset", "wipe", "delete library", "change university"]),

  page("about", ["version", "license", "licence", "copyright", "open source", "credits", "privacy", "data"]),
  ...section("about", "Where your data goes", ["privacy", "data flow", "egress", "mineru", "voyage", "groq", "third party", "academic integrity"]),
  ...section("about", "License", ["licence", "apache"]),
  ...section("about", "Third-party notices", ["notices", "open source", "fonts", "ffmpeg", "attribution", "credits"]),

  page("agents", ["ai", "cli"]),
  ...section("agents", "CLI agents", ["claude code", "codex", "opencode", "antigravity", "install", "sign in", "update", "upgrade", "version"]),
  ...section("agents", "Antigravity approvals", ["permissions", "revoke"]),

  page("instructions", ["custom instructions", "preferences", "personal", "personalise", "personalize", "profile", "study plan", "how I study", "learning style", "system prompt"]),
  ...section("instructions", "Your name", ["name", "call me", "nickname", "greeting", "home"]),
  ...section("instructions", "How you like to study", ["instructions", "plan", "prompt", "tutor", "learn"]),

  page("skills", ["ai", "skill", "skills", "mcp", "servers", "plugins", "connectors", "SKILL.md", "slash", "commands", "instructions", "tools", "switch", "turn off", "disable", "enable", "off"]),
  // The page's tabs and groups; a result switches to its tab (and a group's pill).
  ...section("skills", "Skills", ["skill", "slash", "SKILL.md", "instructions", "commands", "turn off a skill", "disable skill", "enable skill"]),
  ...section("skills", "Oculus skills", ["built in", "app"]),
  ...section("skills", "Personal skills", ["home", "~/.claude/skills", "~/.agents/skills", "~/.codex/skills", "your own"]),
  ...section("skills", "Plugins", ["plugin", "bundle", "marketplace", "hooks", "bundled skills", "bundled servers", "turn off a plugin", "disable plugin"]),
  ...section("skills", "MCP servers", ["mcp", "server", "model context protocol", "connector", "tools", "command", "remote", "turn off a server", "disable server", "enable server"]),
  ...section("skills", "Your servers", ["mcp", "config", "~/.claude.json", "config.toml", "opencode.json"]),
  ...section("skills", "From your Claude account", ["mcp", "connectors", "claude.ai", "account"]),

  page("opencode", ["ai", "models", "providers"]),
  // The page's two tabs; it switches to the one a result names.
  ...section("opencode", "Providers", ["sign in", "connect", "disconnect", "api key", "oauth"]),
  ...section("opencode", "Models", ["offered", "hidden", "picker", "price", "context", "capabilities"]),

  page("translation", ["ai", "language", "translate", "right-click", "selection", "code explanation"]),
  ...rows("translation", "Translation", [
    ["Learning language", ["course language", "taught in", "source language", "key terms", "english"]],
    ["Translate to", ["my language", "target language", "mother tongue", "locale"]],
  ]),

  page("jobs", ["ai", "model", "reasoning"]),
  ...rows("jobs", "Jobs", JOBS.map((job) => [job.label] as const)),

  page("parsing", ["pdf", "library"]),
  ...section("parsing", "Pipeline", ["pdf"], [["PDFs tracked"], ["Parsed"]]),
  ...section("parsing", "PDF processing", ["mineru", "parse", "pdf"], [
    ["Parser", ["engine"]],
    ["MinerU API token"],
    ["Accept an expired download certificate", ["certificate", "tls", "ssl"]],
    ["Server address", ["url", "local"]],
    ["Server status"],
  ]),

  page("embeddings", ["library", "search", "vectors"]),
  ...section("embeddings", "Search index", ["embedding", "vectors", "reindex", "voyage"], [
    ["Embedding model"],
    ["Voyage API key"],
    ["Pages indexed"],
    ["Files indexed"],
    ["Search space"],
    ["Not indexed"],
    ["Voyage plan"],
    ["Free allowance", ["stop indexing", "limit", "budget"]],
    ["Build the index"],
  ]),

  page("transcription", ["library", "captions", "subtitles", "video", "speech to text"]),
  ...rows("transcription", "Transcription", [
    ["Language", ["locale", "english", "accent", "auto-detect"]],
    ["Engines", ["order", "fallback", "priority", "reorder", "transcription engines"]],
    ["Groq", ["groq api key", "cloud", "free tier", "whisper"]],
    ["Local Whisper", ["whisper", "whisper.cpp", "local", "offline", "gpu", "metal"]],
    ["Whisper model", ["whisper", "model", "download", "large", "turbo", "memory", "ram"]],
    ["On-device speech", ["apple", "offline", "local", "mac"]],
    ["Dictation cleanup", ["dictation", "tidy", "voice", "qwen", "groq", "fallback", "engine", "automatic", "off", "s1-mini"]],
    ...(isMac
      ? [["S1-mini by Superwhisper", ["s1-mini", "superwhisper", "dictation", "local", "offline", "download"]] satisfies Row]
      : []),
  ]),

  page("narration", ["studio", "voice", "tts", "text to speech", "speech"]),
  ...rows("narration", "Narration voice", [
    ["Engine", ["narration engine", "kokoro", "built in", "tts server"]],
    ["Model and pronunciation pack", ["kokoro", "download", "delete", "offline", "g2p", "pronunciation", "model"]],
    ["Voices", ["kokoro", "download all", "grade", "accent", "sample", "preview", "listen", "play", "hear"]],
    ["Server URL", ["address", "base url", "tts server", "openai compatible"]],
    ["Model", ["list models", "tts model"]],
    ["Voice", ["speaker", "af_heart", "am_michael", "downloaded"]],
    ["Speed", ["rate", "pace"]],
  ]),

  page("word-timing", ["studio", "aligner", "alignment", "word cues", "timing"]),
  ...rows("word-timing", "Word timing", [
    ["wav2vec2 base (English)", ["aligner model", "download", "delete", "wav2vec2"]],
  ]),
];

/**
 * Entries matching `query` (case-insensitive substring of title, keywords or
 * page label), best first: title prefix, then title, keyword, page label.
 */
export function searchSettings(query: string): SettingsEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const rank = (entry: SettingsEntry): number => {
    const title = entry.title.toLowerCase();
    if (title.startsWith(q)) return 0;
    if (title.includes(q)) return 1;
    if (entry.keywords?.some((k) => k.includes(q))) return 2;
    if (settingsPage(entry.page).label.toLowerCase().includes(q)) return 3;
    return -1;
  };
  return SETTINGS_ENTRIES.map((entry) => ({ entry, score: rank(entry) }))
    .filter((r) => r.score >= 0)
    .sort((a, b) => a.score - b.score)
    .map((r) => r.entry);
}
