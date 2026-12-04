import { describe, expect, test } from "bun:test";
import { fmtDay } from "@/lib/format/format";

import {
  NOTHING_OFF,
  NO_FILTER,
  agentNotes,
  filterCount,
  passesFilter,
  pluginMatches,
  pluginSite,
  pluginsOn,
  serverSite,
  siteHosts,
  toggled,
  allCurrent,
  auditUrlFor,
  changeMarks,
  changeSummary,
  removedFiles,
  updateSpan,
  fileSize,
  firstSentence,
  installedLine,
  parseSkillSource,
  scriptCount,
  shortCommit,
  skillNameProblem,
  suggestSkillName,
  takenSkillNames,
  groupAction,
  ignoresHint,
  isOn,
  isSwitchable,
  serversOn,
  setRow,
  setRows,
  skillsOn,
  joinAgents,
  matchPlugin,
  pluginSkillsLine,
  pluginSummary,
  serverMatches,
  serverRuns,
  serverSections,
  serverSetUpIn,
  skillMatches,
  skillSections,
  skillPlugins,
  skillSectionsWithRows,
  skillTotal,
  type ExtraPlugin,
  type ExtraServer,
  type ExtraSkill,
} from "@/lib/harness/extras";

function skill(name: string, more: Partial<ExtraSkill> = {}): ExtraSkill {
  return {
    name,
    description: "",
    group: "personal",
    path: `/home/.claude/skills/${name}/SKILL.md`,
    agents: ["claude"],
    userInvocable: true,
    origin: "folder",
    locked: null,
    usedBy: null,
    ignoresSwitch: [],
    installed: null,
    icon: null,
    ...more,
  };
}

function plugin(name: string, skills: string[], more: Partial<ExtraPlugin> = {}): ExtraPlugin {
  return {
    name,
    label: name[0].toUpperCase() + name.slice(1),
    ids: [{ provider: "claude", id: `${name}@market` }],
    agents: ["claude", "codex"],
    skills: skills.map((s) => ({ name: s, description: `Does ${s}.` })),
    servers: [],
    hooks: false,
    ignoresSwitch: [],
    icon: null,
    site: null,
    ...more,
  };
}

function server(id: string, more: Partial<ExtraServer> = {}): ExtraServer {
  return {
    id,
    label: id.split(":").pop()!,
    group: "own",
    sources: [{ provider: "claude", name: id.split(":").pop()! }],
    agents: ["claude"],
    plugin: null,
    transport: "command",
    runs: "uvx",
    lastChat: null,
    ignoresSwitch: [],
    ...more,
  };
}

describe("firstSentence", () => {
  test("stops at the first full stop followed by a space", () => {
    expect(firstSentence("Creates decks. Use when a deck is involved.")).toBe("Creates decks.");
  });

  test("a dot inside a file name or a version ends nothing", () => {
    expect(firstSentence("Use when a .pptx file or v1.2 is involved. More here.")).toBe(
      "Use when a .pptx file or v1.2 is involved.",
    );
  });

  test("e.g. and i.e. end nothing", () => {
    expect(firstSentence("Draws charts, e.g. bar charts, i.e. simple ones. Then more.")).toBe(
      "Draws charts, e.g. bar charts, i.e. simple ones.",
    );
  });

  test("a dot inside backticks ends nothing", () => {
    expect(firstSentence("Runs `oculus widget check. now` on it. Then more.")).toBe(
      "Runs `oculus widget check. now` on it.",
    );
  });

  test("an unclosed run of backticks is text, so a fence's name ends nothing early", () => {
    expect(firstSentence("Draws cards as ```ui fences. Use for a table.")).toBe("Draws cards as ```ui fences.");
    expect(firstSentence("Runs ``a ` b. c`` now. Then more.")).toBe("Runs ``a ` b. c`` now.");
  });

  test("a closing quote or bracket stays with its sentence", () => {
    expect(firstSentence('Says "stop." Then more.')).toBe('Says "stop."');
    expect(firstSentence("Asks (why?) first. Then more.")).toBe("Asks (why?) first.");
  });

  test("question and exclamation marks end a sentence", () => {
    expect(firstSentence("Stuck? Ask here.")).toBe("Stuck?");
  });

  test("collapses whitespace and falls back to the whole text", () => {
    expect(firstSentence("  One line\n  with no end  ")).toBe("One line with no end");
    expect(firstSentence("")).toBe("");
  });
});

describe("search", () => {
  test("a skill matches on its name or description, case aside", () => {
    const s = skill("show-me", { description: "Explains with Diagrams." });
    expect(skillMatches(s, "SHOW")).toBe(true);
    expect(skillMatches(s, "diagram")).toBe(true);
    expect(skillMatches(s, "vercel")).toBe(false);
    expect(skillMatches(s, "  ")).toBe(true);
  });

  test("a plugin matching by name lists all it brings; by a part, only the parts that match", () => {
    const vercel = plugin("vercel", ["ai-sdk", "deploy", "env"], { servers: ["plugin:vercel:edge"] });
    const edge = server("plugin:vercel:edge", { group: "plugin", plugin: "vercel", runs: "mcp.example.dev" });
    const other = server("own:notes-server");
    const servers = [other, edge];
    expect(matchPlugin(vercel, servers, "verc")).toEqual({
      plugin: vercel,
      skills: vercel.skills,
      servers: [edge],
      own: [edge],
      byPart: false,
    });
    expect(matchPlugin(vercel, servers, "deploy")).toEqual({
      plugin: vercel,
      skills: [vercel.skills[1]],
      servers: [],
      own: [edge],
      byPart: true,
    });
    expect(matchPlugin(vercel, servers, "example.dev")).toEqual({
      plugin: vercel,
      skills: [],
      servers: [edge],
      own: [edge],
      byPart: true,
    });
    expect(matchPlugin(vercel, servers, "nothing")).toBeNull();
  });

  test("a server matches on its label, any agent's name for it, or what it runs", () => {
    const s = server("account:Notion", {
      group: "account",
      sources: [{ provider: "claude", name: "claude.ai Notion" }],
      transport: "remote",
      runs: "mcp.notion.com",
    });
    expect(serverMatches(s, "notion")).toBe(true);
    expect(serverMatches(s, "claude.ai")).toBe(true);
    expect(serverMatches(s, "mcp.notion")).toBe(true);
    expect(serverMatches(s, "gmail")).toBe(false);
  });
});

describe("counts and groups", () => {
  const skills = [
    skill("oculus-library", { group: "oculus" }),
    skill("oculus-plan", { group: "oculus" }),
    skill("notes-kit"),
  ];
  const vercel = plugin("vercel", ["ai-sdk", "deploy", "env"], { servers: ["plugin:vercel:vercel"] });
  const stripe = plugin("stripe", ["stripe-docs"]);
  const vercelServer = server("plugin:vercel:vercel", { group: "plugin", plugin: "vercel" });
  const extras = { plugins: [vercel, stripe], servers: [server("own:notes-server"), vercelServer] };

  test("skill groups come in page order and hold only skills with a folder of their own", () => {
    expect(skillSections(skills, "all", "").map((s) => [s.id, s.skills.length])).toEqual([
      ["oculus", 2],
      ["personal", 1],
    ]);
  });

  test("only groups with rows are offered as pills; Installed has none yet", () => {
    expect(skillSectionsWithRows(skills)).toEqual(["oculus", "personal"]);
    expect(skillSectionsWithRows([skill("oculus-ui", { group: "oculus" })])).toEqual(["oculus"]);
  });

  test("a scope keeps one group, and a query drops groups with no match", () => {
    expect(skillSections(skills, "personal", "").map((s) => s.id)).toEqual(["personal"]);
    expect(skillSections(skills, "all", "plan").map((s) => [s.id, s.skills.length])).toEqual([["oculus", 1]]);
    expect(skillSections(skills, "all", "deploy")).toEqual([]);
  });

  test("the Skills tab lists each plugin with skills, with all of them or those a query matches", () => {
    const rows = (query: string) =>
      skillPlugins(extras, query).map((m) => [m.plugin.name, m.skills.map((s) => s.name), pluginSkillsLine(m)]);
    expect(rows("")).toEqual([
      ["vercel", ["ai-sdk", "deploy", "env"], "3 skills"],
      ["stripe", ["stripe-docs"], "1 skill"],
    ]);
    expect(rows("deploy")).toEqual([["vercel", ["deploy"], "1 of 3 skills"]]);
    expect(rows("nothing")).toEqual([]);
    expect(skillTotal({ skills, plugins: extras.plugins })).toBe(7);
  });

  test("a plugin with no skill to list is left off the Skills tab", () => {
    const edge = server("plugin:hooks-only:edge", { group: "plugin", plugin: "hooks-only", runs: "mcp.example.dev" });
    const bare = plugin("hooks-only", [], { servers: [edge.id] });
    const all = { plugins: [vercel, bare], servers: [vercelServer, edge] };
    expect(skillPlugins(all, "").map((m) => m.plugin.name)).toEqual(["vercel"]);
    expect(skillPlugins(all, "example.dev")).toEqual([]);
  });

  test("a plugin on the Skills tab narrows by its own switch", () => {
    const off = { ...NOTHING_OFF, plugins: [{ name: "vercel", ids: vercel.ids }] };
    const names = (status: "on" | "off") =>
      skillPlugins(extras, "", { filter: { ...NO_FILTER, status }, off }).map((m) => m.plugin.name);
    expect(names("off")).toEqual(["vercel"]);
    expect(names("on")).toEqual(["stripe"]);
  });

  test("the Plugins tab lists every plugin, each with its own servers", () => {
    const rows = pluginMatches(extras, "");
    expect(rows.map((m) => [m.plugin.name, m.skills.length, m.servers.length])).toEqual([
      ["vercel", 3, 1],
      ["stripe", 1, 0],
    ]);
  });

  test("a plugin's server has a group of its own on the MCP servers tab", () => {
    expect(serverSections(extras.servers, "").map((s) => [s.id, s.servers.length])).toEqual([
      ["own", 1],
      ["plugin", 1],
    ]);
  });

  test("server groups keep their order and leave out empty ones", () => {
    const list = [server("account:Gmail", { group: "account" }), vercelServer, server("own:notes-server")];
    expect(serverSections(list, "").map((s) => [s.id, s.servers.length])).toEqual([
      ["own", 1],
      ["plugin", 1],
      ["account", 1],
    ]);
    expect(serverSections(list, "gmail").map((s) => s.id)).toEqual(["account"]);
  });
});

describe("row text", () => {
  test("a plugin's line counts skills, servers and hooks, singular and plural", () => {
    expect(pluginSummary({ skills: Array.from({ length: 43 }, (_, i) => ({ name: `s${i}`, description: "" })), servers: ["v"], hooks: true })).toBe(
      "43 skills · 1 MCP server · hooks",
    );
    expect(pluginSummary({ skills: [{ name: "a", description: "" }], servers: ["a", "b"], hooks: false })).toBe(
      "1 skill · 2 MCP servers",
    );
    expect(pluginSummary({ skills: [], servers: [], hooks: true })).toBe("hooks");
  });

  test("how a server runs names a command or a host, or just its transport", () => {
    expect(serverRuns({ transport: "command", runs: "uvx" })).toBe("Local command · uvx");
    expect(serverRuns({ transport: "remote", runs: "mcp.vercel.com" })).toBe("Remote · mcp.vercel.com");
    expect(serverRuns({ transport: "remote", runs: null })).toBe("Remote");
  });

  test("where a server is set up", () => {
    const plugins = [plugin("vercel", [])];
    const own = server("own:notes-server", {
      sources: [
        { provider: "claude", name: "notes-server" },
        { provider: "codex", name: "notes-server" },
      ],
    });
    expect(serverSetUpIn(own, plugins)).toBe("Claude Code and Codex config");
    expect(serverSetUpIn(server("plugin:vercel:vercel", { group: "plugin", plugin: "vercel" }), plugins)).toBe(
      "Vercel plugin",
    );
    expect(serverSetUpIn(server("account:Notion", { group: "account" }), plugins)).toBe("Claude account");
  });

  test("agents join with commas and a final and", () => {
    expect(joinAgents(["claude"])).toBe("Claude Code");
    expect(joinAgents(["claude", "codex", "opencode"])).toBe("Claude Code, Codex and opencode");
  });

  test("only agents with a note are named", () => {
    expect(
      agentNotes([
        { provider: "claude", installed: true, via: "cli", note: null },
        { provider: "codex", installed: false, via: "none", note: "Codex isn't installed." },
      ]),
    ).toEqual([{ provider: "codex", note: "Codex isn't installed." }]);
  });
});

describe("switches", () => {
  const notesKit = skill("notes-kit");
  const plan = skill("oculus-plan", { group: "oculus", locked: "Every chat's brief names it." });
  const vercel = plugin("vercel", ["ai-sdk", "deploy", "env"], { servers: ["plugin:vercel:vercel"] });
  const notes = server("own:notes-server", {
    sources: [
      { provider: "claude", name: "notes-server" },
      { provider: "codex", name: "notes-server" },
    ],
  });
  const vercelServer = server("plugin:vercel:vercel", { group: "plugin", plugin: "vercel" });

  test("everything is on until it is listed as off", () => {
    expect(isOn(NOTHING_OFF, { kind: "skill", skill: notesKit })).toBe(true);
    expect(isOn({ ...NOTHING_OFF, skills: ["notes-kit"] }, { kind: "skill", skill: notesKit })).toBe(false);
  });

  test("turning a row off stores it with its per-agent keys; on again removes it", () => {
    let off = setRow(NOTHING_OFF, { kind: "plugin", plugin: vercel }, false);
    expect(off.plugins).toEqual([{ name: "vercel", ids: vercel.ids }]);
    off = setRow(off, { kind: "server", server: notes }, false);
    expect(off.servers).toEqual([{ id: "own:notes-server", sources: notes.sources }]);
    off = setRow(off, { kind: "plugin", plugin: vercel }, true);
    expect(off.plugins).toEqual([]);
    expect(setRow(off, { kind: "server", server: notes }, false)).toBe(off);
  });

  test("a locked built-in stays on and cannot be switched", () => {
    const row = { kind: "skill", skill: plan } as const;
    expect(isSwitchable(row)).toBe(false);
    expect(setRow(NOTHING_OFF, row, false)).toBe(NOTHING_OFF);
    expect(isOn({ ...NOTHING_OFF, skills: ["oculus-plan"] }, row)).toBe(true);
  });

  test("a plugin's server follows its plugin and has no switch of its own", () => {
    const row = { kind: "server", server: vercelServer } as const;
    expect(isSwitchable(row)).toBe(false);
    const off = setRow(NOTHING_OFF, { kind: "plugin", plugin: vercel }, false);
    expect(isOn(off, row)).toBe(false);
    expect(setRow(NOTHING_OFF, row, false)).toBe(NOTHING_OFF);
  });

  test("a group turns every switchable row, leaving locked ones alone", () => {
    const rows = [
      { kind: "skill", skill: plan },
      { kind: "skill", skill: notesKit },
      { kind: "skill", skill: skill("plans") },
    ] as const;
    expect(groupAction(NOTHING_OFF, rows)).toBe("off");
    const off = setRows(NOTHING_OFF, rows, false);
    expect(off.skills).toEqual(["notes-kit", "plans"]);
    expect(groupAction(off, rows)).toBe("on");
    expect(setRows(off, rows, true).skills).toEqual([]);
    expect(groupAction(NOTHING_OFF, [{ kind: "skill", skill: plan }])).toBeNull();
  });

  test("each tab counts its rows that are on, a plugin's skills and servers with their plugin", () => {
    const extras = {
      skills: [notesKit, plan],
      plugins: [vercel],
      servers: [notes, vercelServer],
      off: { skills: ["notes-kit", "oculus-plan"], plugins: [{ name: "vercel", ids: vercel.ids }], servers: [] },
    };
    expect(skillsOn(extras)).toBe(1);
    expect(skillsOn({ ...extras, off: NOTHING_OFF })).toBe(5);
    expect(serversOn(extras)).toBe(1);
    expect(serversOn({ ...extras, off: NOTHING_OFF })).toBe(2);
    expect(pluginsOn(extras)).toBe(0);
    expect(pluginsOn({ ...extras, off: NOTHING_OFF })).toBe(1);
  });

  test("an agent that ignores the switch is named", () => {
    expect(ignoresHint([])).toBeNull();
    expect(ignoresHint(["antigravity"])).toBe("Antigravity always loads this");
    expect(ignoresHint(["opencode", "antigravity"])).toBe("opencode and Antigravity always load this");
  });
});

describe("filters", () => {
  const notesKit = skill("notes-kit", { agents: ["claude"] });
  const plans = skill("plans", { agents: ["codex"] });
  const vercel = plugin("vercel", ["ai-sdk", "deploy"], { agents: ["claude", "codex"], servers: ["plugin:vercel:vercel"] });
  const stripe = plugin("stripe", ["stripe-docs"], { agents: ["claude"] });
  const local = server("own:notes-server");
  const remote = server("own:linear", { transport: "remote", lastChat: "needs-sign-in", agents: ["codex"] });
  const vercelServer = server("plugin:vercel:vercel", { group: "plugin", plugin: "vercel", transport: "remote" });
  const off = { skills: ["plans"], plugins: [{ name: "vercel", ids: vercel.ids }], servers: [] };
  const skills = [notesKit, plans];
  const names = (f: Partial<typeof NO_FILTER>) =>
    skillSections(skills, "all", "", { filter: { ...NO_FILTER, ...f }, off }).flatMap((s) => s.skills.map((k) => k.name));
  const plugins = (f: Partial<typeof NO_FILTER>, query = "") =>
    pluginMatches({ plugins: [vercel, stripe], servers: [vercelServer] }, query, {
      filter: { ...NO_FILTER, ...f },
      off,
    }).map((m) => m.plugin.name);

  test("no filter narrows nothing, and the count is the sections set", () => {
    expect(filterCount(NO_FILTER)).toBe(0);
    expect(passesFilter({ kind: "skill", skill: plans }, undefined)).toBe(true);
    expect(filterCount({ status: "on", agents: ["claude", "codex"], transports: [], lastChat: ["unused"] })).toBe(3);
  });

  test("On and Off follow the switches, a plugin by its own", () => {
    expect(names({ status: "on" })).toEqual(["notes-kit"]);
    expect(names({ status: "off" })).toEqual(["plans"]);
    expect(plugins({ status: "on" })).toEqual(["stripe"]);
    expect(plugins({ status: "off" })).toEqual(["vercel"]);
  });

  test("an agent keeps the rows it loads; several agents keep any of theirs", () => {
    expect(names({ agents: ["codex"] })).toEqual(["plans"]);
    expect(names({ agents: ["claude", "codex"] })).toEqual(["notes-kit", "plans"]);
    expect(names({ agents: ["opencode"] })).toEqual([]);
    expect(plugins({ agents: ["codex"] })).toEqual(["vercel"]);
  });

  test("a filter and a query narrow together", () => {
    expect(plugins({ status: "off" }, "deploy")).toEqual(["vercel"]);
    expect(plugins({ status: "on" }, "deploy")).toEqual([]);
    expect(skillSections(skills, "all", "plans", { filter: { ...NO_FILTER, status: "on" }, off })).toEqual([]);
  });

  test("servers also narrow by how they run and what the last chat said", () => {
    const ids = (f: Partial<typeof NO_FILTER>) =>
      serverSections([local, remote, vercelServer], "", { filter: { ...NO_FILTER, ...f }, off }).flatMap((s) =>
        s.servers.map((v) => v.id),
      );
    expect(ids({ transports: ["remote"] })).toEqual(["own:linear", "plugin:vercel:vercel"]);
    expect(ids({ lastChat: ["unused"] })).toEqual(["own:notes-server", "plugin:vercel:vercel"]);
    expect(ids({ lastChat: ["needs-sign-in", "failed"] })).toEqual(["own:linear"]);
    expect(ids({ status: "off" })).toEqual(["plugin:vercel:vercel"]);
    expect(ids({ transports: ["remote"], agents: ["codex"] })).toEqual(["own:linear"]);
  });

  test("a chip adds its value, or drops it when it is there", () => {
    expect(toggled(["claude"], "codex")).toEqual(["claude", "codex"]);
    expect(toggled(["claude", "codex"], "claude")).toEqual(["codex"]);
  });
});

describe("site icons", () => {
  const linear = server("own:linear", { transport: "remote", runs: "mcp.linear.app" });
  const local = server("own:notes-server");
  const unknown = server("account:Gmail", { group: "account", transport: "remote", runs: null });
  const stripeServer = server("plugin:stripe:stripe", {
    group: "plugin",
    plugin: "stripe",
    transport: "remote",
    runs: "mcp.stripe.com",
  });
  const stripe = plugin("stripe", ["stripe-docs"], { servers: ["plugin:stripe:stripe"] });
  const servers = [linear, local, unknown, stripeServer];

  test("a remote server is its host; a local command and an unknown host have none", () => {
    expect(serverSite(linear)).toBe("mcp.linear.app");
    expect(serverSite(local)).toBeNull();
    expect(serverSite(unknown)).toBeNull();
  });

  test("a plugin with no icon is its website, else its first remote server; one with an icon asks for nothing", () => {
    expect(pluginSite({ ...stripe, site: "docs.stripe.com" }, servers)).toBe("docs.stripe.com");
    expect(pluginSite(stripe, servers)).toBe("mcp.stripe.com");
    expect(pluginSite({ ...stripe, icon: "data:image/png;base64,AAAA" }, servers)).toBeNull();
    expect(pluginSite(plugin("frontend-design", ["frontend-design"]), servers)).toBeNull();
  });

  test("every host is asked for once", () => {
    expect(siteHosts({ plugins: [stripe, plugin("acme", [])], servers })).toEqual(["mcp.linear.app", "mcp.stripe.com"]);
  });
});

describe("pasted links", () => {
  const repo = { owner: "anthropics", repo: "skills", ref: null, path: null, skill: null };

  test("every accepted form reads as its repository, folder or skill", () => {
    expect(parseSkillSource("anthropics/skills")).toEqual(repo);
    expect(parseSkillSource("  anthropics/skills@v1.2 ")).toEqual({ ...repo, ref: "v1.2" });
    expect(parseSkillSource("https://github.com/anthropics/skills")).toEqual(repo);
    expect(parseSkillSource("https://github.com/anthropics/skills.git/")).toEqual(repo);
    expect(parseSkillSource("github.com/anthropics/skills")).toEqual(repo);
    expect(parseSkillSource("https://github.com/anthropics/skills/tree/main/skills/pptx")).toEqual({
      ...repo,
      ref: "main",
      path: "skills/pptx",
    });
    expect(parseSkillSource("https://skills.sh/anthropics/skills/pptx")).toEqual({ ...repo, skill: "pptx" });
    expect(parseSkillSource("npx skills add anthropics/skills --skill pptx")).toEqual({ ...repo, skill: "pptx" });
    expect(parseSkillSource("bunx skills add https://github.com/anthropics/skills -s pdf")).toEqual({ ...repo, skill: "pdf" });
    expect(parseSkillSource("pnpm dlx skills add anthropics/skills")).toEqual(repo);
  });

  test("a tree ref with a slash takes its first segment as the ref", () => {
    expect(parseSkillSource("https://github.com/a/b/tree/feature/x/skills")).toMatchObject({ ref: "feature", path: "x/skills" });
  });

  test("near misses are refused", () => {
    for (const text of [
      "",
      "anthropics",
      "a/b/c",
      "https://example.com/my-skill",
      "https://gitlab.com/a/b",
      "https://github.com/anthropics",
      "npx skills add",
      "npx other add a/b",
    ]) {
      expect(parseSkillSource(text)).toBeNull();
    }
  });
});

describe("install names", () => {
  const taken = new Set(["pdf", "pptx", "pdf-2"]);

  test("the Agent Skills rule", () => {
    expect(skillNameProblem("notes-kit", taken)).toBeNull();
    expect(skillNameProblem("", taken)).toBe("Give it a name.");
    expect(skillNameProblem("Notes", taken)).toMatch(/lowercase/);
    expect(skillNameProblem("notes--kit", taken)).toMatch(/single hyphens/);
    expect(skillNameProblem("-notes", taken)).toMatch(/single hyphens/);
    expect(skillNameProblem("a".repeat(65), taken)).toMatch(/64/);
    expect(skillNameProblem("pdf", taken)).toBe("A skill called pdf is already here.");
  });

  test("a suggestion is free", () => {
    expect(suggestSkillName("pdf", taken)).toBe("pdf-3");
    expect(suggestSkillName("docx", taken)).toBe("docx-2");
  });

  test("taken names include plugins' skills", () => {
    const names = takenSkillNames({ skills: [skill("notes-kit")], plugins: [plugin("vercel", ["deploy"])] });
    expect([...names].sort()).toEqual(["deploy", "notes-kit"]);
  });
});

describe("review and row text", () => {
  test("scripts are counted", () => {
    expect(scriptCount({ files: [{ rel: "a.py", size: 1, script: true }, { rel: "SKILL.md", size: 1, script: false }] })).toBe(1);
  });

  test("sizes keep one decimal below ten", () => {
    expect(fileSize(812)).toBe("812 B");
    expect(fileSize(9626)).toBe("9.4 KB");
    expect(fileSize(19 * 1024 + 300)).toBe("19 KB");
    expect(fileSize(1.25 * 1024 * 1024)).toBe("1.3 MB");
  });

  test("an installed row says where it came from", () => {
    expect(shortCommit("a3f9c21d0e4b")).toBe("a3f9c21");
    const at = `${new Date().getFullYear()}-12-02T09:30:00Z`;
    expect(installedLine({ source: "anthropics/skills", commit: "a3f9c21d0e4b", installedAt: at, updatedAt: null })).toBe(
      `anthropics/skills · a3f9c21 · added ${fmtDay(new Date(at))}`,
    );
  });
});

describe("updates", () => {
  const update = (name: string, status: "current" | "available" | "gone" | "failed") => ({
    name,
    commit: "a3f9c21d0e4b",
    latestCommit: status === "available" ? "9d0e4b1a2b3c" : "a3f9c21d0e4b",
    status,
    reason: null,
    reviewId: status === "available" ? "u1" : null,
  });

  test("Up to date only when every skill is current", () => {
    expect(allCurrent([update("pdf", "current"), update("xlsx", "current")])).toBe(true);
    expect(allCurrent([update("pdf", "current"), update("xlsx", "gone")])).toBe(false);
    expect(allCurrent([])).toBe(false);
  });

  const review = {
    fromCommit: "a3f9c21d0e4b",
    toCommit: "9d0e4b1a2b3c",
    changes: [
      { rel: "SKILL.md", change: "changed" as const, script: false },
      { rel: "scripts/fill.py", change: "added" as const, script: true },
      { rel: "forms.md", change: "removed" as const, script: false },
      { rel: "reference.md", change: "changed" as const, script: false },
    ],
  };

  test("changed files are tagged and removed ones listed", () => {
    expect(changeMarks(review).get("scripts/fill.py")).toBe("added");
    expect(removedFiles(review)).toEqual(["forms.md"]);
    expect(changeSummary(review.changes)).toBe("2 changed · 1 added · 1 removed");
    expect(changeSummary([])).toBe("No file changed");
  });

  test("the commits it moves between", () => {
    expect(updateSpan(review)).toBe("From a3f9c21 to 9d0e4b1.");
  });

  test("an installed skill's audit page", () => {
    expect(auditUrlFor("anthropics/skills", "pdf")).toBe("https://skills.sh/anthropics/skills/pdf");
    expect(auditUrlFor("anthropics/skills/document-skills", "pdf")).toBe("https://skills.sh/anthropics/skills/pdf");
    expect(auditUrlFor("nonsense", "pdf")).toBeNull();
  });

  test("an updated row says when it was updated", () => {
    const at = `${new Date().getFullYear()}-12-03T10:00:00Z`;
    expect(
      installedLine({ source: "anthropics/skills", commit: "9d0e4b1a2b3c", installedAt: "2026-12-02T09:30:00Z", updatedAt: at }),
    ).toBe(`anthropics/skills · 9d0e4b1 · updated ${fmtDay(new Date(at))}`);
  });
});
