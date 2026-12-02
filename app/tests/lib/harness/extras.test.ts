import { describe, expect, test } from "bun:test";

import {
  NOTHING_OFF,
  agentNotes,
  firstSentence,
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
  pluginSummary,
  serverMatches,
  serverRuns,
  serverSections,
  serverSetUpIn,
  skillMatches,
  skillSections,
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

  test("a plugin matching by name lists every skill; by a skill, only the matches", () => {
    const vercel = plugin("vercel", ["ai-sdk", "deploy", "env"]);
    expect(matchPlugin(vercel, "verc")).toEqual({ plugin: vercel, skills: vercel.skills, bySkill: false });
    expect(matchPlugin(vercel, "deploy")).toEqual({ plugin: vercel, skills: [vercel.skills[1]], bySkill: true });
    expect(matchPlugin(vercel, "nothing")).toBeNull();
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
  const extras = {
    skills: [
      skill("oculus-library", { group: "oculus" }),
      skill("oculus-plan", { group: "oculus" }),
      skill("notes-server"),
    ],
    plugins: [plugin("vercel", ["ai-sdk", "deploy", "env"]), plugin("stripe", ["stripe-docs"])],
  };

  test("a plugin counts as its number of skills", () => {
    expect(skillTotal(extras)).toBe(3 + 4);
  });

  test("groups come in page order, each with its count, summing to the total", () => {
    const sections = skillSections(extras, "all", "");
    expect(sections.map((s) => [s.id, s.count])).toEqual([
      ["oculus", 2],
      ["personal", 1],
      ["plugins", 4],
    ]);
    expect(sections.reduce((n, s) => n + s.count, 0)).toBe(skillTotal(extras));
  });

  test("only groups with rows are offered as pills; Installed has none yet", () => {
    expect(skillSectionsWithRows(extras)).toEqual(["oculus", "personal", "plugins"]);
    expect(skillSectionsWithRows({ skills: [skill("oculus-ui", { group: "oculus" })], plugins: [] })).toEqual([
      "oculus",
    ]);
  });

  test("a scope keeps one group, and a query drops groups with no match", () => {
    expect(skillSections(extras, "personal", "").map((s) => s.id)).toEqual(["personal"]);
    const hits = skillSections(extras, "all", "deploy");
    expect(hits.map((s) => [s.id, s.count])).toEqual([["plugins", 1]]);
    expect(hits[0].plugins[0].bySkill).toBe(true);
  });

  test("server groups keep their order and leave out empty ones", () => {
    const list = [server("account:Gmail", { group: "account" }), server("own:notes-server")];
    expect(serverSections(list, "").map((s) => [s.id, s.servers.length])).toEqual([
      ["own", 1],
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

  test("the on-count counts a plugin as its skills", () => {
    const extras = {
      skills: [notesKit, plan],
      plugins: [vercel],
      servers: [notes, vercelServer],
      off: { skills: ["notes-kit", "oculus-plan"], plugins: [{ name: "vercel", ids: vercel.ids }], servers: [] },
    };
    expect(skillsOn(extras)).toBe(1);
    expect(skillsOn({ ...extras, off: NOTHING_OFF })).toBe(2 + 3);
    expect(serversOn(extras)).toBe(1);
  });

  test("an agent that ignores the switch is named", () => {
    expect(ignoresHint([])).toBeNull();
    expect(ignoresHint(["antigravity"])).toBe("Antigravity always loads this");
    expect(ignoresHint(["opencode", "antigravity"])).toBe("opencode and Antigravity always load this");
  });
});
