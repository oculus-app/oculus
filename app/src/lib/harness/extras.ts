import { invoke } from "@tauri-apps/api/core";
import type { Provider } from "./providers";
import { providerLabel } from "./registry";
import { fmtDay } from "@/lib/format/format";

/**
 * What each agent loads into a chat beyond Oculus's own setup: skills,
 * plugins and MCP servers (`harness_extras`), and the pure helpers Settings →
 * Skills and MCP draws them with. Rust reads config files and asks CLIs that
 * are already running; it never starts a server or makes a billed call
 * (docs/harness.md).
 */
export interface Extras {
  /** Always four, in `PROVIDER_IDS` order. */
  agents: ExtraAgentState[];
  skills: ExtraSkill[];
  plugins: ExtraPlugin[];
  servers: ExtraServer[];
  /** What is switched off for Oculus chats; everything else is on. */
  off: ExtrasOff;
}

/** The `agent_extras` settings row: only what is off, each item with the
 *  per-agent keys its bridge needs at spawn. */
export interface ExtrasOff {
  skills: string[];
  plugins: { name: string; ids: { provider: Provider; id: string }[] }[];
  servers: { id: string; sources: { provider: Provider; name: string }[] }[];
}

export interface ExtraAgentState {
  provider: Provider;
  installed: boolean;
  /** "cli": the CLI answered a free list call. "files": read from its config
   *  files and skill folders. "none": the CLI is not installed. */
  via: "cli" | "files" | "none";
  /** One short sentence when the CLI was not asked or did not answer, else null. */
  note: string | null;
}

export type ExtraSkillGroup = "oculus" | "installed" | "personal";

export interface ExtraSkill {
  /** The name the CLIs know it by. */
  name: string;
  /** The whole description; a row shows `firstSentence` of it. */
  description: string;
  group: ExtraSkillGroup;
  /** The resolved `SKILL.md`, or null when only a CLI reports the skill (a
   *  skill synced from a Claude account). A null path opens nothing. */
  path: string | null;
  /** The agents that load it, in `PROVIDER_IDS` order. */
  agents: Provider[];
  userInvocable: boolean;
  origin: "folder" | "account";
  /** Why the switch is fixed on, or null when it can be switched. */
  locked: string | null;
  /** A feature that needs this skill ("Studio's New video uses this"), or null. */
  usedBy: string | null;
  /** Agents that keep loading it when it is off. */
  ignoresSwitch: Provider[];
  /** Set on group "installed" rows: `owner/repo` (plus `/path` when not the
   *  root), the full commit and when it was installed. */
  installed: { source: string; commit: string; installedAt: string; updatedAt: string | null } | null;
}

export interface ExtraPluginSkill {
  name: string;
  description: string;
}

export interface ExtraPlugin {
  /** Row key: the plugin's name without its marketplace (`vercel`). */
  name: string;
  /** A display name (`Vercel`). */
  label: string;
  /** Each agent's own id for it (`vercel@claude-plugins-official`). */
  ids: { provider: Provider; id: string }[];
  agents: Provider[];
  /** Its skills, by the name after the `plugin:` prefix, sorted. */
  skills: ExtraPluginSkill[];
  /** The `id`s of the `servers` rows it brings. */
  servers: string[];
  hooks: boolean;
  ignoresSwitch: Provider[];
}

export type ExtraServerGroup = "own" | "plugin" | "account";
export type LastChat = "connected" | "needs-sign-in" | "failed" | "off";

export interface ExtraServer {
  /** Unique across groups: `own:<name>`, `plugin:<plugin>:<name>`, `account:<name>`. */
  id: string;
  label: string;
  group: ExtraServerGroup;
  /** Each agent's own name for the server. */
  sources: { provider: Provider; name: string }[];
  agents: Provider[];
  /** `ExtraPlugin.name` when group is "plugin", else null. */
  plugin: string | null;
  transport: "command" | "remote";
  /** A command's file name or a remote host, never its arguments, environment,
   *  headers or a URL's path; null when unknown. */
  runs: string | null;
  /** What the last chat that reported its servers said; null when none has. */
  lastChat: LastChat | null;
  ignoresSwitch: Provider[];
}

/** `refresh` asks Claude Code again instead of taking its answer of the last
 *  minute. */
export function harnessExtras(refresh = false): Promise<Extras> {
  return invoke<Extras>("harness_extras", { refresh });
}

/** Stores what is off (Rust refuses a locked built-in and drops unknown
 *  shapes) and returns what it stored. */
export function harnessExtrasSet(off: ExtrasOff): Promise<ExtrasOff> {
  return invoke<ExtrasOff>("harness_extras_set", { off });
}

/** Dots that end no sentence: "e.g. this", "i.e. that". */
const ABBREVIATIONS = new Set(["e.g", "i.e", "eg", "ie", "vs", "cf", "etc", "approx", "incl"]);
const CLOSERS = new Set(['"', "'", "”", "’", ")", "]", "*", "_"]);

/**
 * The first sentence of `text`, whitespace collapsed: up to the first `.`,
 * `!` or `?` outside backticks and brackets, not ending an abbreviation such
 * as "e.g.", and followed by whitespace (so `.pptx` and `v1.2` end nothing).
 * The whole text when no sentence ends before it does.
 */
export function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  let depth = 0;
  for (let i = 0; i < flat.length; i++) {
    const ch = flat[i];
    if (ch === "`") {
      // A code span runs to the next run of as many backticks; a run with no
      // partner (an unclosed ```ui) is plain text.
      let n = 1;
      while (flat[i + n] === "`") n++;
      const close = flat.indexOf("`".repeat(n), i + n);
      i = close < 0 ? i + n - 1 : close + n - 1;
      continue;
    }
    if (ch === "(" || ch === "[") depth++;
    if ((ch === ")" || ch === "]") && depth > 0) depth--;
    if (depth > 0 || (ch !== "." && ch !== "!" && ch !== "?")) continue;
    let end = i + 1;
    while (end < flat.length && CLOSERS.has(flat[end])) end++;
    if (end >= flat.length) return flat;
    if (flat[end] !== " ") continue;
    if (ch === ".") {
      const word = flat.slice(0, i).split(" ").pop()?.toLowerCase().replace(/^[("'“‘]+/, "") ?? "";
      if (ABBREVIATIONS.has(word)) continue;
    }
    return flat.slice(0, end);
  }
  return flat;
}

function normalise(query: string): string {
  return query.trim().toLowerCase();
}

function has(value: string | null | undefined, q: string): boolean {
  return !!value && value.toLowerCase().includes(q);
}

export function skillMatches(skill: Pick<ExtraSkill, "name" | "description">, query: string): boolean {
  const q = normalise(query);
  return !q || has(skill.name, q) || has(skill.description, q);
}

/** A plugin under a query, with the skills to list when it opens: all of
 *  them when the plugin itself matches, else the ones that do. */
export interface PluginMatch {
  plugin: ExtraPlugin;
  skills: ExtraPluginSkill[];
  /** Only its skills matched, so the row opens on them. */
  bySkill: boolean;
}

export function matchPlugin(plugin: ExtraPlugin, query: string): PluginMatch | null {
  const q = normalise(query);
  if (!q || has(plugin.label, q) || has(plugin.name, q)) return { plugin, skills: plugin.skills, bySkill: false };
  const skills = plugin.skills.filter((s) => skillMatches(s, q));
  return skills.length ? { plugin, skills, bySkill: true } : null;
}

export function serverMatches(server: ExtraServer, query: string): boolean {
  const q = normalise(query);
  return (
    !q ||
    has(server.label, q) ||
    has(server.runs, q) ||
    has(server.plugin, q) ||
    server.sources.some((s) => has(s.name, q))
  );
}

export type SkillSectionId = ExtraSkillGroup | "plugins";

/** The Skills tab's groups, in page order. */
export const SKILL_SECTIONS: readonly { id: SkillSectionId; label: string; note: string; source: string }[] = [
  { id: "oculus", label: "Oculus", note: "Built in", source: "Oculus" },
  { id: "installed", label: "Installed", note: "Added here", source: "Installed" },
  { id: "personal", label: "Personal", note: "From your own agent folders", source: "Personal" },
  { id: "plugins", label: "Plugins", note: "Bundles your agents installed", source: "Plugin" },
];

export function skillSourceLabel(group: SkillSectionId): string {
  return SKILL_SECTIONS.find((s) => s.id === group)?.source ?? group;
}

export interface SkillSection {
  id: SkillSectionId;
  label: string;
  note: string;
  skills: ExtraSkill[];
  plugins: PluginMatch[];
  /** Skills in it, a plugin counting as its number of skills. */
  count: number;
}

/** A plugin's weight in a count: its number of skills. */
export function pluginSkillCount(plugins: readonly { skills: readonly unknown[] }[]): number {
  return plugins.reduce((n, p) => n + p.skills.length, 0);
}

/** Every skill the agents load, each plugin counted as its skills. */
export function skillTotal(extras: Pick<Extras, "skills" | "plugins">): number {
  return extras.skills.length + pluginSkillCount(extras.plugins);
}

/** The groups that have rows at all: the scope pills a page offers. */
export function skillSectionsWithRows(extras: Pick<Extras, "skills" | "plugins">): SkillSectionId[] {
  return SKILL_SECTIONS.map((s) => s.id).filter((id) =>
    id === "plugins" ? extras.plugins.length > 0 : extras.skills.some((s) => s.group === id),
  );
}

/**
 * The Skills tab's groups under a scope and a query, empty groups left out.
 * A group's count is what it shows: matching skills, or the skills listed
 * under matching plugins.
 */
export function skillSections(
  extras: Pick<Extras, "skills" | "plugins">,
  scope: "all" | SkillSectionId,
  query: string,
): SkillSection[] {
  const out: SkillSection[] = [];
  for (const section of SKILL_SECTIONS) {
    if (scope !== "all" && scope !== section.id) continue;
    if (section.id === "plugins") {
      const plugins = extras.plugins.flatMap((p) => matchPlugin(p, query) ?? []);
      if (plugins.length) out.push({ ...section, skills: [], plugins, count: pluginSkillCount(plugins) });
    } else {
      const skills = extras.skills.filter((s) => s.group === section.id && skillMatches(s, query));
      if (skills.length) out.push({ ...section, skills, plugins: [], count: skills.length });
    }
  }
  return out;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** A plugin row's second line: "43 skills · 1 MCP server · hooks". */
export function pluginSummary(plugin: Pick<ExtraPlugin, "skills" | "servers" | "hooks">): string {
  const parts: string[] = [];
  if (plugin.skills.length) parts.push(plural(plugin.skills.length, "skill", "skills"));
  if (plugin.servers.length) parts.push(plural(plugin.servers.length, "MCP server", "MCP servers"));
  if (plugin.hooks) parts.push("hooks");
  return parts.length ? parts.join(" · ") : "No skills or servers";
}

/** The MCP servers tab's groups, in page order. */
export const SERVER_SECTIONS: readonly { id: ExtraServerGroup; label: string; note: string }[] = [
  { id: "own", label: "Your servers", note: "Set up in an agent's own config" },
  { id: "plugin", label: "From plugins", note: "Follow their plugin's switch" },
  { id: "account", label: "From your Claude account", note: "Connectors your sign-in brings" },
];

export interface ServerSection {
  id: ExtraServerGroup;
  label: string;
  note: string;
  servers: ExtraServer[];
}

export function serverSections(servers: readonly ExtraServer[], query: string): ServerSection[] {
  return SERVER_SECTIONS.flatMap((section) => {
    const list = servers.filter((s) => s.group === section.id && serverMatches(s, query));
    return list.length ? [{ ...section, servers: list }] : [];
  });
}

/** How a server runs: "Local command · uvx", "Remote · mcp.vercel.com", or
 *  the bare transport when `runs` is unknown. */
export function serverRuns(server: Pick<ExtraServer, "transport" | "runs">): string {
  const kind = server.transport === "command" ? "Local command" : "Remote";
  return server.runs ? `${kind} · ${server.runs}` : kind;
}

/** "Claude Code", "Claude Code and Codex", "Claude Code, Codex and opencode". */
export function joinAgents(agents: readonly Provider[]): string {
  const labels = [...new Set(agents)].map(providerLabel);
  if (labels.length <= 1) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

/** Where a server is set up: "Claude Code and Codex config", "Vercel plugin",
 *  "Claude account". */
export function serverSetUpIn(
  server: Pick<ExtraServer, "group" | "sources" | "plugin">,
  plugins: readonly Pick<ExtraPlugin, "name" | "label">[],
): string {
  if (server.group === "account") return "Claude account";
  if (server.group === "plugin") {
    const label = plugins.find((p) => p.name === server.plugin)?.label ?? server.plugin;
    return label ? `${label} plugin` : "A plugin";
  }
  const agents = joinAgents(server.sources.map((s) => s.provider));
  return agents ? `${agents} config` : "Agent config";
}

/** The agents with something to say about how their lists were read. */
export function agentNotes(agents: readonly ExtraAgentState[]): { provider: Provider; note: string }[] {
  return agents.flatMap((a) => (a.note ? [{ provider: a.provider, note: a.note }] : []));
}

export const NOTHING_OFF: ExtrasOff = { skills: [], plugins: [], servers: [] };

/** One switchable row of the page. */
export type ExtraRow =
  | { kind: "skill"; skill: Pick<ExtraSkill, "name" | "locked"> }
  | { kind: "plugin"; plugin: Pick<ExtraPlugin, "name" | "ids"> }
  | { kind: "server"; server: Pick<ExtraServer, "id" | "group" | "plugin" | "sources"> };

export function isOn(off: ExtrasOff, row: ExtraRow): boolean {
  switch (row.kind) {
    case "skill":
      return row.skill.locked != null || !off.skills.includes(row.skill.name);
    case "plugin":
      return !off.plugins.some((p) => p.name === row.plugin.name);
    case "server":
      // A plugin's server follows its plugin.
      if (row.server.group === "plugin") return !off.plugins.some((p) => p.name === row.server.plugin);
      return !off.servers.some((s) => s.id === row.server.id);
  }
}

/** Whether the row has a switch of its own: not a locked built-in, not a
 *  plugin's server. */
export function isSwitchable(row: ExtraRow): boolean {
  if (row.kind === "skill") return row.skill.locked == null;
  if (row.kind === "server") return row.server.group !== "plugin";
  return true;
}

/** `off` with `row` switched to `on`; unchanged for a row with no switch. */
export function setRow(off: ExtrasOff, row: ExtraRow, on: boolean): ExtrasOff {
  if (!isSwitchable(row) || isOn(off, row) === on) return off;
  switch (row.kind) {
    case "skill": {
      const name = row.skill.name;
      return { ...off, skills: on ? off.skills.filter((n) => n !== name) : [...off.skills, name] };
    }
    case "plugin": {
      const { name, ids } = row.plugin;
      return {
        ...off,
        plugins: on ? off.plugins.filter((p) => p.name !== name) : [...off.plugins, { name, ids }],
      };
    }
    case "server": {
      const { id, sources } = row.server;
      return {
        ...off,
        servers: on ? off.servers.filter((s) => s.id !== id) : [...off.servers, { id, sources }],
      };
    }
  }
}

/** `off` with every switchable row in `rows` set to `on`. */
export function setRows(off: ExtrasOff, rows: readonly ExtraRow[], on: boolean): ExtrasOff {
  return rows.reduce((next, row) => setRow(next, row, on), off);
}

/** What a group's header offers: "off" while any switchable row is on, "on"
 *  once all are off, null when none can be switched. */
export function groupAction(off: ExtrasOff, rows: readonly ExtraRow[]): "off" | "on" | null {
  const switchable = rows.filter(isSwitchable);
  if (switchable.length === 0) return null;
  return switchable.some((r) => isOn(off, r)) ? "off" : "on";
}

/** Skills on for Oculus chats, a plugin counting as its skills: the "17" of
 *  "17 of 79 on". */
export function skillsOn(extras: Pick<Extras, "skills" | "plugins" | "off">): number {
  const skills = extras.skills.filter((skill) => isOn(extras.off, { kind: "skill", skill })).length;
  const plugins = extras.plugins
    .filter((plugin) => isOn(extras.off, { kind: "plugin", plugin }))
    .reduce((n, p) => n + p.skills.length, 0);
  return skills + plugins;
}

export function serversOn(extras: Pick<Extras, "servers" | "off">): number {
  return extras.servers.filter((server) => isOn(extras.off, { kind: "server", server })).length;
}

/** "Antigravity always loads this", "Antigravity and opencode always load
 *  this"; null when every agent follows the switch. */
export function ignoresHint(agents: readonly Provider[]): string | null {
  if (agents.length === 0) return null;
  return `${joinAgents(agents)} always ${new Set(agents).size === 1 ? "loads" : "load"} this`;
}

/** What a pasted link names: a GitHub repository, a folder of it, a skill. */
export interface SkillSourceRef {
  owner: string;
  repo: string;
  /** Null: the default branch. */
  ref: string | null;
  /** A folder inside the repository. */
  path: string | null;
  /** A skill named by skills.sh or `--skill`. */
  skill: string | null;
}

export interface ReviewFile {
  /** Relative to the skill's folder. */
  rel: string;
  size: number;
  /** An executable bit, a shebang or a script extension. */
  script: boolean;
}

export interface ReviewSkill {
  name: string;
  description: string;
  /** Its folder inside the repository ("" for the root). */
  rel: string;
  /** The staged `SKILL.md`, absolute, for `SkillFiles`. */
  skillMd: string;
  files: ReviewFile[];
  /** Why it cannot install under this name, or null. */
  clash: "oculus" | "personal" | "installed" | "plugin" | null;
  /** Picked to start with: the skill the link named, or the only one. */
  picked: boolean;
}

/** A fetched repository, unpacked into staging for review. */
export interface SkillReview {
  id: string;
  source: SkillSourceRef;
  /** The full SHA. */
  commit: string;
  skills: ReviewSkill[];
  /** skills.sh's page for the repository or the named skill. */
  auditUrl: string;
}

/** Downloads and unpacks the repository a pasted link names, for review.
 *  Nothing is installed. */
export function harnessSkillFetch(text: string): Promise<SkillReview> {
  return invoke<SkillReview>("harness_skill_fetch", { text });
}

/** Installs the picked skills of a reviewed fetch, each under `as` when set. */
export function harnessSkillInstall(id: string, picks: { name: string; as: string | null }[]): Promise<Extras> {
  return invoke<Extras>("harness_skill_install", { id, picks });
}

/** Drops a fetch's staging folder. */
export function harnessSkillDiscard(id: string): Promise<void> {
  return invoke<void>("harness_skill_discard", { id });
}

/** Removes an installed skill: its folder, its links and its lock entry. */
export function harnessSkillRemove(name: string): Promise<Extras> {
  return invoke<Extras>("harness_skill_remove", { name });
}

/** What the link field takes, as said under it and in a refusal. */
export const SKILL_LINK_FORMS =
  "owner/repo, a github.com link, a skills.sh link, or the “npx skills add” line from skills.sh";

const OWNER = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})";
const REPO = "[A-Za-z0-9._-]+";
const SHORT = new RegExp(`^(${OWNER})/(${REPO})(?:@([^\\s@]+))?$`);
const GITHUB = new RegExp(`^(?:https?://)?(?:www\\.)?github\\.com/(${OWNER})/(${REPO})(?:/tree/([^/\\s]+)(?:/(\\S+?))?)?/?$`);
const SKILLS_SH = new RegExp(`^(?:https?://)?(?:www\\.)?skills\\.sh/(${OWNER})/(${REPO})(?:/([a-z0-9-]+))?/?$`);
const RUNNER = /^(?:npx|bunx|pnpm\s+dlx)\s+(?:-y\s+)?skills(?:@\S+)?\s+add\s+/;

function repoName(repo: string): string | null {
  const name = repo.replace(/\.git$/, "");
  return name && name !== "." && name !== ".." ? name : null;
}

/**
 * The page's own reading of pasted text, so Continue waits for something
 * plausible; Rust parses it again and decides. The forms are
 * `SKILL_LINK_FORMS`'s. A `tree/<ref>/<path>` takes the first segment as
 * the ref, as Rust does.
 */
export function parseSkillSource(text: string): SkillSourceRef | null {
  let t = text.trim();
  let skill: string | null = null;
  const runner = t.match(RUNNER);
  if (runner) {
    const words = t.slice(runner[0].length).split(/\s+/);
    let source: string | null = null;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (w === "--skill" || w === "-s") skill = words[++i] ?? null;
      else if (w.startsWith("--skill=")) skill = w.slice("--skill=".length);
      else if (w.startsWith("-")) continue;
      else source ??= w;
    }
    if (!source) return null;
    t = source;
  }
  const short = t.match(SHORT);
  if (short) {
    const repo = repoName(short[2]);
    return repo ? { owner: short[1], repo, ref: short[3] ?? null, path: null, skill } : null;
  }
  const gh = t.match(GITHUB);
  if (gh) {
    const repo = repoName(gh[2]);
    return repo ? { owner: gh[1], repo, ref: gh[3] ?? null, path: gh[4] ?? null, skill } : null;
  }
  const sh = t.match(SKILLS_SH);
  if (sh) {
    const repo = repoName(sh[2]);
    return repo ? { owner: sh[1], repo, ref: null, path: null, skill: sh[3] ?? skill } : null;
  }
  return null;
}

/** Why `name` cannot be a skill's name here, or null. The Agent Skills rule:
 *  1 to 64 lowercase letters, digits and single hyphens between them. */
export function skillNameProblem(name: string, taken: ReadonlySet<string>): string | null {
  if (!name) return "Give it a name.";
  if (name.length > 64) return "A name is 64 characters at most.";
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
    return "Use lowercase letters, digits and single hyphens between them.";
  }
  if (taken.has(name)) return `A skill called ${name} is already here.`;
  return null;
}

/** A free name to offer for a skill whose own is taken: `pptx-2`, `pptx-3`… */
export function suggestSkillName(name: string, taken: ReadonlySet<string>): string {
  const base = name.slice(0, 60).replace(/-+$/, "") || "skill";
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Every name a new skill could clash with: skills, and plugins' skills. */
export function takenSkillNames(extras: Pick<Extras, "skills" | "plugins">): Set<string> {
  return new Set([...extras.skills.map((s) => s.name), ...extras.plugins.flatMap((p) => p.skills.map((s) => s.name))]);
}

export function scriptCount(skill: Pick<ReviewSkill, "files">): number {
  return skill.files.filter((f) => f.script).length;
}

/** "812 B", "9.4 KB", "19 KB", "1.2 MB": one decimal below ten. */
export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let v = bytes / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[u]}`;
}

export function shortCommit(commit: string): string {
  return commit.slice(0, 7);
}

/** An installed row's line: "anthropics/skills · a3f9c21 · added 2 Dec". */
/** An installed row's line: "anthropics/skills · a3f9c21 · added 2 Dec",
 *  or "… · updated 3 Dec" once it has been updated. */
export function installedLine(installed: NonNullable<ExtraSkill["installed"]>): string {
  const [verb, at] = installed.updatedAt ? ["updated", installed.updatedAt] : ["added", installed.installedAt];
  const day = new Date(at);
  const when = Number.isNaN(day.getTime()) ? "" : ` · ${verb} ${fmtDay(day)}`;
  return `${installed.source} · ${shortCommit(installed.commit)}${when}`;
}

/** Where a review's skills come from: "anthropics/skills", with the folder
 *  when the link named one. */
export function sourceLabel(source: SkillSourceRef): string {
  return source.path ? `${source.owner}/${source.repo}/${source.path}` : `${source.owner}/${source.repo}`;
}

/** What a check found for one installed skill. */
export interface SkillUpdate {
  name: string;
  /** The installed commit. */
  commit: string;
  /** The source's commit now; null when it could not be read. */
  latestCommit: string | null;
  status: "current" | "available" | "gone" | "failed";
  /** Why it is gone or failed, said on the row. */
  reason: string | null;
  /** The staged new version, for `harnessSkillUpdateReview`. */
  reviewId: string | null;
}

export type FileChangeKind = "added" | "removed" | "changed";

export interface UpdateReview {
  name: string;
  fromCommit: string;
  toCommit: string;
  /** The staged new `SKILL.md`, for `SkillFiles`. */
  skillMd: string;
  /** The installed `SKILL.md`, shown beside the new one. */
  installedSkillMd: string;
  changes: { rel: string; change: FileChangeKind; script: boolean }[];
  /** The new version's files. */
  files: ReviewFile[];
}

/** Fetches every installed skill's source and compares it with what is
 *  installed. Only ever run from the Check for updates button. */
export function harnessSkillCheckUpdates(): Promise<SkillUpdate[]> {
  return invoke<SkillUpdate[]>("harness_skill_check_updates");
}

export function harnessSkillUpdateReview(reviewId: string, name: string): Promise<UpdateReview> {
  return invoke<UpdateReview>("harness_skill_update_review", { reviewId, name });
}

/** Replaces an installed skill with the reviewed new version. */
export function harnessSkillUpdate(reviewId: string, name: string): Promise<Extras> {
  return invoke<Extras>("harness_skill_update", { reviewId, name });
}

/** What a finished check says on the Installed header: "Up to date" when
 *  every skill is current, else nothing (the rows say the rest). */
export function allCurrent(updates: readonly SkillUpdate[]): boolean {
  return updates.length > 0 && updates.every((u) => u.status === "current");
}

/** Each changed file by its path, for the review's file list. */
export function changeMarks(review: Pick<UpdateReview, "changes">): Map<string, FileChangeKind> {
  return new Map(review.changes.map((c) => [c.rel, c.change]));
}

/** Files the new version no longer has: listed in the review, not openable. */
export function removedFiles(review: Pick<UpdateReview, "changes">): string[] {
  return review.changes.filter((c) => c.change === "removed").map((c) => c.rel);
}

/** "From a3f9c21 to 9d0e4b1." */
export function updateSpan(review: Pick<UpdateReview, "fromCommit" | "toCommit">): string {
  return `From ${shortCommit(review.fromCommit)} to ${shortCommit(review.toCommit)}.`;
}

/** skills.sh's page for an installed skill, from its `owner/repo[/path]`
 *  source; null for a source that is not one. */
export function auditUrlFor(source: string, name: string): string | null {
  const [owner, repo] = source.split("/");
  return owner && repo ? `https://skills.sh/${owner}/${repo}/${name}` : null;
}

/** "2 changed · 1 added · 1 removed", in that order, leaving out none. */
export function changeSummary(changes: readonly { change: FileChangeKind }[]): string {
  const count = (k: FileChangeKind) => changes.filter((c) => c.change === k).length;
  const parts = (["changed", "added", "removed"] as const).flatMap((k) => (count(k) ? [`${count(k)} ${k}`] : []));
  return parts.length ? parts.join(" · ") : "No file changed";
}
