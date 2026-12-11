import {
  ArrowsClockwise,
  CalendarBlank,
  Cards,
  Chat,
  ClockCounterClockwise,
  Cube,
  Exam,
  Folder,
  House,
  Kanban,
  ListChecks,
  Note,
  Palette,
  SquaresFour,
  Translate,
  BookOpen,
  type Icon,
} from "@phosphor-icons/react";

import { DRIVE_HREF, DRIVE_RECENT_HREF } from "@/lib/drive/routes";
import { COMPONENTS_HREF, PRONUNCIATION_HREF, THEMES_HREF, VIDEOS_HREF } from "@/lib/studio/routes";
import { SETTINGS_PAGES, type SettingsPageId } from "./settings";

/**
 * Every page the Search tab's Go to mode lists, and the words each is found
 * by. The words are kept by hand, like `settings.ts`: what the page is called
 * elsewhere, and the tasks it does. No model reads them. `matchPages` is the
 * pure matcher; the screen is `app/src/pages/search/goto/`.
 */

export type GotoGroup = "Sections" | "Settings" | "Studio";

export const GOTO_GROUPS: readonly GotoGroup[] = ["Sections", "Settings", "Studio"];

export interface GotoPage {
  /** The route; a Settings page's is `/settings/<id>`. */
  path: string;
  /** The title's parts: `["Settings", "Appearance"]` reads "Settings · Appearance". */
  crumbs: readonly string[];
  group: GotoGroup;
  icon: Icon;
  /** One line: what the page is for. */
  description: string;
  /** Synonyms and tasks, as a person would say them. */
  words: readonly string[];
}

export const pageTitle = (p: Pick<GotoPage, "crumbs">) => p.crumbs.join(" · ");

const SECTIONS: readonly GotoPage[] = [
  {
    path: "/",
    crumbs: ["Home"],
    group: "Sections",
    icon: House,
    description: "Your week, new files and what is due",
    words: ["start", "dashboard", "overview", "activity", "upcoming", "recent", "today", "main"],
  },
  {
    path: "/chat",
    crumbs: ["Chat"],
    group: "Sections",
    icon: Chat,
    description: "Ask anything about your courses",
    words: ["ask", "tutor", "question", "ai", "assistant", "agent", "thread", "conversation", "claude", "help", "explain"],
  },
  {
    path: "/calendar",
    crumbs: ["Calendar"],
    group: "Sections",
    icon: CalendarBlank,
    description: "Classes, due dates and your own events",
    words: ["schedule", "timetable", "dates", "due", "deadline", "classes", "events", "week", "month", "when"],
  },
  {
    path: "/tasks",
    crumbs: ["Tasks"],
    group: "Sections",
    icon: ListChecks,
    description: "Your to-dos, with due dates and statuses",
    words: ["todo", "to do", "checklist", "assignment", "deadline", "due", "kanban", "board", "add a task", "remind"],
  },
  {
    path: "/projects",
    crumbs: ["Projects"],
    group: "Sections",
    icon: Kanban,
    description: "Groups of tasks, one board each",
    words: ["board", "kanban", "group", "plan", "essay", "assignment", "columns", "status", "new project"],
  },
  {
    path: "/subjects",
    crumbs: ["Subjects"],
    group: "Sections",
    icon: BookOpen,
    description: "Your courses: reopens the last subject you were in",
    words: ["courses", "course", "classes", "units", "modules", "lectures", "files", "announcements", "assignments", "discussion", "lessons", "overview"],
  },
  {
    path: DRIVE_HREF,
    crumbs: ["Drive"],
    group: "Sections",
    icon: Folder,
    description: "Every file and folder on disk",
    words: ["files", "folders", "documents", "uploads", "downloads", "notebooks", "canvases", "notes", "my drive", "browse", "pdf", "new document"],
  },
  {
    path: DRIVE_RECENT_HREF,
    crumbs: ["Drive", "Recent"],
    group: "Sections",
    icon: ClockCounterClockwise,
    description: "Files you opened lately",
    words: ["history", "latest", "last opened", "files", "reopen", "lately"],
  },
  {
    path: "/revision",
    crumbs: ["Revision", "Cheat sheet"],
    group: "Sections",
    icon: Note,
    description: "Notes to keep for the exam",
    words: ["exam", "study", "notes", "formulas", "summary", "sheet", "one page", "test", "prepare"],
  },
  {
    path: "/revision/review",
    crumbs: ["Revision", "Review"],
    group: "Sections",
    icon: Cards,
    description: "Flashcards that come back when you need them",
    words: ["flashcards", "cards", "spaced repetition", "memorise", "memorize", "recall", "study", "exam", "revise"],
  },
  {
    path: "/revision/quizzes",
    crumbs: ["Revision", "Quizzes"],
    group: "Sections",
    icon: Exam,
    description: "Practice questions made from your course",
    words: ["quiz", "questions", "practice", "test", "exam", "mock", "multiple choice", "make a quiz"],
  },
  {
    path: "/revision/artifacts",
    crumbs: ["Revision", "Artifacts"],
    group: "Sections",
    icon: SquaresFour,
    description: "Interactive pages you made to study from",
    words: ["interactive", "explainer", "visual", "diagram", "html", "study aid", "saved", "generated"],
  },
  {
    path: "/sync",
    crumbs: ["Sync"],
    group: "Sections",
    icon: ArrowsClockwise,
    description: "Pull in what changed on Canvas, Echo360 and Ed",
    words: ["refresh", "update", "download", "canvas", "echo360", "ed", "new files", "lectures", "fetch", "import", "progress", "index", "indexing"],
  },
];

const STUDIO: readonly GotoPage[] = [
  {
    path: VIDEOS_HREF,
    crumbs: ["Studio", "Videos"],
    group: "Studio",
    icon: SquaresFour,
    description: "Videos you make from your notes",
    words: ["video", "render", "movie", "explainer", "animation", "make a video", "export", "mp4", "narrated"],
  },
  {
    path: COMPONENTS_HREF,
    crumbs: ["Studio", "Components"],
    group: "Studio",
    icon: Cube,
    description: "The building blocks videos are made of",
    words: ["blocks", "parts", "playground", "scenes", "elements", "preview", "library"],
  },
  {
    path: THEMES_HREF,
    crumbs: ["Studio", "Themes"],
    group: "Studio",
    icon: Palette,
    description: "Colours and type for the videos you make",
    words: ["colours", "colors", "fonts", "style", "look", "video theme", "palette", "design"],
  },
  {
    path: PRONUNCIATION_HREF,
    crumbs: ["Studio", "Pronunciation"],
    group: "Studio",
    icon: Translate,
    description: "How narration says names and terms",
    words: ["say", "said", "wrong", "mispronounced", "voice", "words", "names", "lexicon", "dictionary", "pronounce", "fix a word"],
  },
];

/** `SETTINGS_PAGES` ids, so a page added to Settings fails the test until it
 *  has a description and words. */
const SETTINGS_INFO: Record<SettingsPageId, { description: string; words: readonly string[] }> = {
  canvas: {
    description: "Your Canvas address and sign in",
    words: ["login", "log in", "sign in", "session", "university", "school", "connect", "disconnect", "okta", "password", "authenticate", "setup", "onboarding", "account", "cookie"],
  },
  calendars: {
    description: "Calendars to import or share",
    words: ["calendar", "ics", "ical", "webcal", "subscribe", "google calendar", "outlook", "icloud", "timetable", "export", "link", "shifts"],
  },
  appearance: {
    description: "Theme, accent colour, window frame and code font",
    words: ["dark", "dark mode", "light", "light mode", "theme", "themes", "night", "colour", "color", "accent", "brand", "glass", "transparent", "translucent", "blur", "font", "code font", "monospace", "look", "style", "system"],
  },
  browser: {
    description: "Search engine, links and history",
    words: ["web", "search engine", "google", "history", "clear history", "links", "default browser", "cookies", "private", "address bar"],
  },
  "device-sharing": {
    description: "Share whiteboards and notebooks with an iPad or phone",
    words: ["share", "sharing", "ipad", "phone", "tablet", "pencil", "qr code", "network", "wifi", "lan", "companion", "device", "devices", "draw"],
  },
  storage: {
    description: "Disk space, the largest files, and starting over",
    words: ["disk", "space", "videos", "delete", "free up", "clean up", "big files", "reset", "start over", "wipe", "change university", "full"],
  },
  about: {
    description: "Version, where your data goes, the licence and third-party notices",
    words: ["version", "license", "licence", "copyright", "open source", "credits", "privacy", "data", "attribution", "notices", "about"],
  },
  agents: {
    description: "The command-line agents Oculus can call",
    words: ["ai", "cli", "claude code", "codex", "antigravity", "install", "update", "upgrade", "version", "permissions", "approvals", "coding agent"],
  },
  instructions: {
    description: "Your name and how you like to study, read by every new chat",
    words: ["custom instructions", "preferences", "personal", "personalise", "personalize", "profile", "name", "greeting", "study plan", "learning style", "system prompt", "tutor"],
  },
  skills: {
    description: "Skills, plugins and MCP servers",
    words: ["skill", "mcp", "servers", "plugins", "connectors", "tools", "slash commands", "instructions", "enable", "disable", "turn off", "extensions", "claude.ai"],
  },
  opencode: {
    description: "opencode providers and the models they offer",
    words: ["ai", "models", "model", "providers", "api key", "sign in", "oauth", "openai", "anthropic", "price", "picker", "context"],
  },
  translation: {
    description: "The language you learn in and the language you translate to",
    words: ["language", "translate", "translation", "right-click", "selection", "learning language", "key terms", "explain code", "my language"],
  },
  jobs: {
    description: "Which model runs each background job",
    words: ["ai", "model", "reasoning", "background", "tasks", "summaries", "which model", "cost", "billing", "attention"],
  },
  parsing: {
    description: "How PDFs are read into pages and text",
    words: ["pdf", "parse", "parser", "mineru", "slides", "library", "ocr", "extract", "text", "server", "certificate", "token"],
  },
  embeddings: {
    description: "The search index of page images",
    words: ["index", "indexing", "search", "voyage", "vectors", "reindex", "embedding", "semantic", "build the index", "api key", "allowance", "budget"],
  },
  transcription: {
    description: "How lectures and dictation become text",
    words: ["captions", "subtitles", "video", "speech to text", "whisper", "groq", "dictation", "language", "microphone", "voice", "lectures", "transcripts", "offline", "apple speech"],
  },
  narration: {
    description: "The voice that reads aloud in videos",
    words: ["voice", "tts", "text to speech", "speech", "kokoro", "speak", "read aloud", "speed", "accent", "studio", "sample", "listen"],
  },
  "word-timing": {
    description: "The model that times each spoken word",
    words: ["aligner", "alignment", "word cues", "timing", "wav2vec2", "subtitles", "karaoke", "sync words", "studio"],
  },
};

const SETTINGS: readonly GotoPage[] = SETTINGS_PAGES.map((p) => ({
  path: `/settings/${p.id}`,
  crumbs: ["Settings", p.label],
  group: "Settings" as const,
  icon: p.icon,
  description: SETTINGS_INFO[p.id].description,
  words: SETTINGS_INFO[p.id].words,
}));

/** Every page, in the order the empty field lists them (group by group). */
export const GOTO_PAGES: readonly GotoPage[] = GOTO_GROUPS.flatMap((g) =>
  [...SECTIONS, ...SETTINGS, ...STUDIO].filter((p) => p.group === g),
);

/** Words that say what the person wants to do, not where: "make the app dark". */
const FILLER = new Set(
  (
    "a an the app my me i we you it its is are to of in on at for with and or please can how do does want need would like " +
    "make set change turn open go show take find get let use put give bring see look page pages"
  ).split(" "),
);

const tokens = (text: string) => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];

/** The words of `query` that say something; none for "make the app". */
export function meaningfulWords(query: string): string[] {
  return tokens(query).filter((w) => !FILLER.has(w));
}

export interface PageMatch {
  page: GotoPage;
  /** The typed words this page was found by, as typed. */
  matched: string[];
  score: number;
}

const NAME_EXACT = 10;
const NAME_PREFIX = 8;
const WORD_EXACT = 6;
const WORD_PREFIX = 4;
const PHRASE = 6;

/** How well one typed word finds a page, 0 for not at all. A trailing "s" is
 *  forgiven ("tasks" finds "task"). */
function scoreWord(word: string, name: readonly string[], words: readonly string[]): number {
  const forms = word.length > 3 && word.endsWith("s") ? [word, word.slice(0, -1)] : [word];
  let best = 0;
  for (const form of forms) {
    for (const n of name) {
      if (n === form) best = Math.max(best, NAME_EXACT);
      else if (n.startsWith(form)) best = Math.max(best, NAME_PREFIX);
    }
    for (const w of words) {
      if (w === form) best = Math.max(best, WORD_EXACT);
      else if (w.startsWith(form)) best = Math.max(best, WORD_PREFIX);
    }
  }
  return best;
}

const PREPARED = new WeakMap<GotoPage, { name: string[]; words: string[]; phrases: string[] }>();
function prepared(page: GotoPage) {
  let p = PREPARED.get(page);
  if (!p) {
    p = {
      name: page.crumbs.flatMap(tokens),
      words: page.words.flatMap(tokens),
      phrases: [...page.words, page.crumbs.join(" ")].map((w) => tokens(w).join(" ")),
    };
    PREPARED.set(page, p);
  }
  return p;
}

/**
 * The pages `query` finds, best first, or every page when it says nothing
 * ("" or only filler). A page matches when any meaningful word starts one of
 * its name's words or its word list's; the order is how many of the typed
 * words it matched, then how well, then the list's own. A phrase typed whole
 * ("dark mode") that sits inside a page's words or name counts extra.
 */
export function matchPages(query: string, pages: readonly GotoPage[] = GOTO_PAGES): PageMatch[] {
  const typed = meaningfulWords(query);
  if (typed.length === 0) return pages.map((page) => ({ page, matched: [], score: 0 }));
  const phrase = typed.join(" ");
  const found: (PageMatch & { order: number })[] = [];
  pages.forEach((page, order) => {
    const { name, words, phrases } = prepared(page);
    const matched: string[] = [];
    let score = 0;
    for (const word of typed) {
      const s = scoreWord(word, name, words);
      if (s > 0) {
        matched.push(word);
        score += s;
      }
    }
    if (matched.length === 0) return;
    if (typed.length > 1 && phrases.some((p) => p.includes(phrase))) score += PHRASE;
    found.push({ page, matched, score, order });
  });
  return found
    .sort((a, b) => b.matched.length - a.matched.length || b.score - a.score || a.order - b.order)
    .map(({ page, matched, score }) => ({ page, matched, score }));
}

/** What "Did you mean" reads for a page: its name and every word it is found by. */
export function pageVocabularyText(page: GotoPage): string {
  return `${page.crumbs.join(" ")} ${page.words.join(" ")}`;
}
