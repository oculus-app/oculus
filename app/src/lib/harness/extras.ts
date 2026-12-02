import { invoke } from "@tauri-apps/api/core";
import type { Provider } from "./providers";
import { providerLabel } from "./registry";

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
}

/** `refresh` asks Claude Code again instead of taking its answer of the last
 *  minute. */
export function harnessExtras(refresh = false): Promise<Extras> {
  return invoke<Extras>("harness_extras", { refresh });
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
  { id: "plugin", label: "From plugins", note: "Brought by a plugin" },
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
