import { describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

import type { Extras } from "@/lib/harness/extras";
import { fmtDay } from "@/lib/format/format";
import { TooltipProvider } from "@/components/ui/tooltip";

// The file preview reaches the lecture player and the editor, which touch
// `window` and `document` as they load. linkedom's stand in while the modules
// load, then go: a stub module would replace the real preview for every
// other test file in the run.
const bare = !("window" in globalThis);
if (bare) {
  const dom = parseHTML("<!doctype html><html><body></body></html>");
  Object.assign(globalThis, { window: dom.window, document: dom.document });
}
const { SkillsAndMcpView } = await import("@/components/settings/skills/SkillsAndMcpSection");
const { PluginsTab } = await import("@/components/settings/skills/PluginsTab");
const { SkillRow } = await import("@/components/settings/skills/SkillRows");
const { SKILL_GROUP_ICON, glyphFor, pluginGlyph, skillGlyph } = await import("@/components/settings/skills/glyphs");
const { OculusIcon } = await import("@/components/icons/OculusIcon");
const { Lightning, PuzzlePiece, StripeLogo, Video } = await import("@phosphor-icons/react");
if (bare) for (const key of ["window", "document"]) delete (globalThis as Record<string, unknown>)[key];

const LONG =
  "Finds and reads coursework across every subject in the library. It searches slides and readings. It lists what a subject has. It prints a page. It never edits a file.";

const EXTRAS: Extras = {
  agents: [
    { provider: "claude", installed: true, via: "cli", note: null },
    { provider: "codex", installed: true, via: "files", note: "Codex wasn't running, so its folders were read." },
    { provider: "opencode", installed: false, via: "none", note: null },
    { provider: "antigravity", installed: false, via: "none", note: null },
  ],
  skills: [
    {
      name: "oculus-library",
      description: LONG,
      group: "oculus",
      path: "/lib/.oculus/agents/.claude/skills/oculus-library/SKILL.md",
      agents: ["claude", "codex"],
      userInvocable: true,
      origin: "folder",
      locked: null,
      usedBy: null,
      ignoresSwitch: [],
      installed: null,
      icon: null,
    },
    {
      name: "notion-notes",
      description: "Writes notes to Notion. More.",
      group: "personal",
      path: null,
      agents: ["claude"],
      userInvocable: true,
      origin: "account",
      locked: null,
      usedBy: null,
      ignoresSwitch: ["antigravity"],
      installed: null,
    },
  ],
  plugins: [
    {
      name: "vercel",
      label: "Vercel",
      ids: [{ provider: "claude", id: "vercel@claude-plugins-official" }],
      agents: ["claude"],
      skills: [
        { name: "ai-sdk", description: "Builds with the AI SDK. More." },
        { name: "deploy", description: "Deploys a project." },
      ],
      servers: ["plugin:vercel:vercel"],
      hooks: true,
      ignoresSwitch: [],
      icon: null,
      site: null,
    },
  ],
  servers: [
    {
      id: "own:notes-server",
      label: "notes-server",
      group: "own",
      sources: [
        { provider: "claude", name: "notes-server" },
        { provider: "codex", name: "notes-server" },
      ],
      agents: ["claude", "codex"],
      plugin: null,
      transport: "command",
      runs: "notes-server",
      lastChat: "connected",
      ignoresSwitch: [],
    },
    {
      id: "plugin:vercel:vercel",
      label: "Vercel",
      group: "plugin",
      sources: [{ provider: "claude", name: "plugin:vercel:vercel" }],
      agents: ["claude"],
      plugin: "vercel",
      transport: "remote",
      runs: "mcp.vercel.com",
      lastChat: "needs-sign-in",
      ignoresSwitch: [],
    },
    {
      id: "account:Gmail",
      label: "Gmail",
      group: "account",
      sources: [{ provider: "claude", name: "claude.ai Gmail" }],
      agents: ["claude"],
      plugin: null,
      transport: "remote",
      runs: null,
      lastChat: null,
      ignoresSwitch: [],
    },
  ],
  off: { skills: ["notion-notes"], plugins: [], servers: [] },
};

const NO_SWITCHING = { setOff: () => {}, changed: false, writeError: null };
const NO_INSTALLS = { take: () => {}, remove: async () => {} };

function render(
  view: "skills" | "mcp" | "plugins",
  extras: Extras | null = EXTRAS,
  error: string | null = null,
  switching = NO_SWITCHING,
) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <TooltipProvider>
        <SkillsAndMcpView
          extras={extras}
          error={error}
          loading={false}
          onReload={() => {}}
          switching={switching}
          initialView={view}
        />
      </TooltipProvider>
    </MemoryRouter>,
  );
}

describe("Skills tab", () => {
  const html = render("skills");

  test("groups with rows, each with its count, and the total in the toolbar", () => {
    expect(html).toContain("Search 4 skills");
    expect(html).toContain('aria-label="Oculus"');
    expect(html).toContain('aria-label="Personal"');
    expect(html).toContain('aria-label="Plugins"');
    expect(html).not.toContain('aria-label="Installed"');
    expect(html).toContain('tabular-nums">3 of 4 on<');
  });

  test("a plugin is one closed row in the last group, counting its skills and ending in a button to its plugin", () => {
    expect(html).toMatch(/<section aria-label="Plugins">.*Switched with their plugin/);
    expect(html).toContain('aria-label="Skills Vercel brings" aria-expanded="false"');
    expect(html).toContain('tabular-nums">2 skills<');
    expect(html).not.toContain("Builds with the AI SDK.");
    expect(html.split('aria-label="View the Vercel plugin"').length - 1).toBe(1);
    expect(html).not.toContain('aria-label="Use Vercel in Oculus chats"');
    expect(html).toMatch(/aria-label="View the Vercel plugin"[^>]*>View plugin<svg/);
    expect(html).not.toContain("2 skills · 1 MCP server · hooks");
    expect(html).not.toContain('aria-label="Turn every switchable row in Plugins');
  });

  test("a group is a band that folds, with its count, what it holds and how many are on", () => {
    expect(html).toMatch(/<section aria-label="Personal"><div class="sticky top-0[^"]*"><button type="button" aria-expanded="true"/);
    expect(html).toContain("From your own agent folders");
    expect(html).toMatch(/tabular-nums">0 on</);
    expect(html).toMatch(/tabular-nums">1 on</);
  });

  test("the columns are the skill, its agents and its switch; the toolbar offers Filter", () => {
    expect(html).not.toContain(">Source<");
    expect(html).toMatch(/<button[^>]*>.*?Filter<\/button>/);
  });

  test("a row shows the first sentence, clamped to two lines and never block", () => {
    expect(html).toContain("Finds and reads coursework across every subject in the library.");
    expect(html).not.toContain("It searches slides");
    expect(html).toMatch(/class="line-clamp-2 text-\[11px\] text-muted-foreground"/);
    expect(html).not.toMatch(/line-clamp-2[^"]*\bblock\b/);
  });

  test("a skill with a folder is a button; one without says why instead", () => {
    expect(html).toContain('aria-label="Open oculus-library"');
    expect(html).not.toContain('aria-label="Open notion-notes"');
    expect(html).toContain("· Claude account");
  });

  test("each agent's mark is named", () => {
    expect(html).toContain('role="img" aria-label="Claude Code"');
    expect(html).toContain('role="img" aria-label="Codex"');
  });

  test("an agent's note is said once, quietly", () => {
    expect(html.split("Codex wasn&#x27;t running").length - 1).toBe(1);
  });
});

describe("Plugins tab", () => {
  const html = render("plugins");

  test("a plugin is one closed row counting what it brings, with the count of plugins on", () => {
    expect(html).toContain("Search 1 plugins");
    expect(html).toContain("2 skills · 1 MCP server · hooks");
    expect(html).toContain('aria-label="What Vercel brings" aria-expanded="false"');
    expect(html).not.toContain("ai-sdk");
    expect(html).toContain('tabular-nums">1 of 1 on<');
    expect(html).toContain('aria-label="Turn every switchable row in Plugins off"');
  });

  test("an opened plugin lists its skills by first sentence and its servers by how they run", () => {
    const opened = renderToStaticMarkup(
      <MemoryRouter>
        <TooltipProvider>
          <PluginsTab
            extras={EXTRAS}
            loading={false}
            error={null}
            onReload={() => {}}
            switching={NO_SWITCHING}
            initialOpen={["vercel"]}
          />
        </TooltipProvider>
      </MemoryRouter>,
    );
    expect(opened).toMatch(/aria-expanded="true"/);
    expect(opened).toContain("Skills · 2");
    expect(opened).toContain("Builds with the AI SDK.");
    expect(opened).not.toContain("Builds with the AI SDK. More.");
    expect(opened).toContain("MCP servers · 1");
    expect(opened).toContain("Remote · mcp.vercel.com");
    expect(opened).toContain("Needs sign-in");
  });

  test("the plugin a row on another tab pointed at wears the hint, closed, and no other does", () => {
    const stripe = { ...EXTRAS.plugins[0], name: "stripe", label: "Stripe", servers: [] };
    const pointed = renderToStaticMarkup(
      <MemoryRouter>
        <TooltipProvider>
          <PluginsTab
            extras={{ ...EXTRAS, plugins: [EXTRAS.plugins[0], stripe] }}
            loading={false}
            error={null}
            onReload={() => {}}
            switching={NO_SWITCHING}
            reveal="stripe"
          />
        </TooltipProvider>
      </MemoryRouter>,
    );
    expect(pointed.split("data-reveal-hint").length - 1).toBe(1);
    expect(pointed).toMatch(/aria-label="What Stripe brings" aria-expanded="false"[^>]*><\/button><span aria-hidden="true" data-reveal-hint/);
    expect(html).not.toContain("data-reveal-hint");
  });

  test("a plugin with an icon of its own draws it; one without takes its vendor's mark", () => {
    const icon = "data:image/png;base64,AAAA";
    const withIcon = render("plugins", { ...EXTRAS, plugins: [{ ...EXTRAS.plugins[0], icon }] });
    expect(withIcon).toContain(`<img src="${icon}"`);
    expect(html).not.toContain("<img src=\"data:");
  });
});

describe("switches", () => {
  const html = render("skills");

  test("every row has a switch named for it, outside the row's own button", () => {
    expect(html).toContain('aria-label="Use oculus-library in Oculus chats"');
    expect(html).not.toMatch(/<button[^>]*>(?:(?!<\/button>).)*<button/);
    const plugins = render("plugins");
    expect(plugins).toContain('aria-label="Use Vercel in Oculus chats"');
    expect(plugins).not.toMatch(/<button[^>]*>(?:(?!<\/button>).)*<button/);
  });

  test("an off row whose agent ignores the switch names it", () => {
    expect(html).toContain("Antigravity always loads this");
  });

  test("each group offers the turn that will happen", () => {
    expect(html).toContain(">Turn all off<");
    expect(html).toContain('aria-label="Turn every switchable row in Personal on"');
  });

  test("a locked built-in shows on, disabled, with its reason", () => {
    const locked = render("skills", {
      ...EXTRAS,
      skills: [{ ...EXTRAS.skills[0], locked: "Every chat's brief names it." }],
    });
    expect(locked).toMatch(/aria-label="Use oculus-library in Oculus chats: on\. Every chat&#x27;s brief names it\."/);
    expect(locked).toMatch(/<button[^>]*role="switch"[^>]*aria-checked="true"[^>]*disabled=""/);
    expect(locked).toMatch(/Every chat&#x27;s brief names it\."[^>]*><svg/);
  });

  test("the apply line shows once a switch changed, naming opencode when installed", () => {
    expect(html).not.toContain("Applies from your next message");
    const changed = render("skills", EXTRAS, null, { ...NO_SWITCHING, changed: true });
    expect(changed).toContain("Applies from your next message");
    expect(changed).not.toContain("opencode takes it");
    const withOpencode = render(
      "skills",
      { ...EXTRAS, agents: EXTRAS.agents.map((a) => (a.provider === "opencode" ? { ...a, installed: true } : a)) },
      null,
      { ...NO_SWITCHING, changed: true },
    );
    expect(withOpencode).toContain("opencode takes it when it next starts");
  });

  test("a failed write is said inline, the rows kept", () => {
    const failed = render("skills", EXTRAS, null, { ...NO_SWITCHING, writeError: "disk full" });
    expect(failed).toContain("Couldn’t save that switch: disk full");
    expect(failed).toContain("oculus-library");
  });

  test("a plugin's server has no switch of its own: its row ends in a button to its plugin", () => {
    const mcp = render("mcp");
    expect(mcp).toContain("Vercel plugin");
    expect(mcp).not.toContain('aria-label="Use Vercel in Oculus chats');
    expect(mcp.split('aria-label="View the Vercel plugin"').length - 1).toBe(1);
    expect(mcp).not.toContain('aria-label="Turn every switchable row in From plugins');
    expect(mcp).toContain('tabular-nums">3 of 3 on<');
  });
});

describe("MCP servers tab", () => {
  const html = render("mcp");

  test("three groups, how each server runs and where it is set up", () => {
    expect(html).toContain("Your servers");
    expect(html).toContain("From plugins");
    expect(html).toContain("From your Claude account");
    expect(html).toContain("Local command · notes-server");
    expect(html).toContain("Remote · mcp.vercel.com");
    expect(html).toMatch(/>Remote</);
    expect(html).toContain("Claude Code and Codex config");
    expect(html).toContain("Claude account");
  });

  test("a row leads with how it runs, named for a screen reader", () => {
    expect(html).toContain('role="img" aria-label="Local command"');
    expect(html).toContain('role="img" aria-label="Remote"');
  });

  test("the last chat's word on each", () => {
    expect(html).toContain("Connected");
    expect(html).toContain("Not used yet");
  });

  test("no servers is a plain empty state", () => {
    const none = render("mcp", { ...EXTRAS, servers: [] });
    expect(none).toContain("None of your agents has an MCP server set up.");
    expect(none).not.toContain('role="alert"');
  });
});

describe("row glyphs", () => {
  test("a built-in takes its own, a vendor's name its mark, and nothing else is guessed", () => {
    expect(skillGlyph("oculus-lectures")).toBe(Video);
    expect(skillGlyph("stripe-docs")).toBe(StripeLogo);
    expect(pluginGlyph("Stripe")).toBe(StripeLogo);
    expect(skillGlyph("pdf")).toBe(Lightning);
    expect(skillGlyph("code-review")).toBe(Lightning);
    expect(pluginGlyph("acme")).toBe(PuzzlePiece);
  });

  test("only whole words of a name count", () => {
    expect(glyphFor("stripes", Lightning)).toBe(Lightning);
    expect(glyphFor("Vercel_Assistant", Lightning)).not.toBe(Lightning);
  });

  test("Oculus's own group wears the app's owl, drawn in the text colour", () => {
    expect(SKILL_GROUP_ICON.oculus).toBe(OculusIcon);
    expect(render("skills")).not.toContain("oculus-mark.svg");
  });
});

describe("loading and failure", () => {
  test("a failed first read is said inline with Try again", () => {
    const html = render("skills", null, "boom");
    expect(html).toContain('role="alert"');
    expect(html).toContain("boom");
    expect(html).toContain("Try again");
  });

  test("a failed refresh keeps the rows", () => {
    const html = render("skills", EXTRAS, "boom");
    expect(html).toContain("Couldn’t refresh: boom");
    expect(html).toContain("oculus-library");
  });
});

describe("installed skills", () => {
  const withInstalled: Extras = {
    ...EXTRAS,
    skills: [
      ...EXTRAS.skills,
      {
        name: "pptx",
        description: "Creates, edits and reads PowerPoint decks. Use when a .pptx file is involved.",
        group: "installed",
        path: "/lib/.oculus/agents/skills-installed/pptx/SKILL.md",
        agents: ["claude", "codex"],
        userInvocable: true,
        origin: "folder",
        locked: null,
        usedBy: null,
        ignoresSwitch: [],
        installed: {
          source: "anthropics/skills",
          commit: "a3f9c21d0e4b5c6a7f8e9d0c1b2a3f4e5d6c7b8a",
          installedAt: `${new Date().getFullYear()}-12-02T09:30:00Z`,
          updatedAt: null,
        },
      },
    ],
  };
  const html = render("skills", withInstalled);

  test("an Installed group, Added here, whose row says where it came from", () => {
    expect(html).toContain('aria-label="Installed"');
    expect(html).toContain("Added here");
    const at = withInstalled.skills[2].installed!.installedAt;
    expect(html).toContain(`anthropics/skills · a3f9c21 · added ${fmtDay(new Date(at))}`);
    expect(html).not.toContain("Creates, edits and reads PowerPoint decks.");
  });

  test("an installed row has a remove action beside its switch; others do not", () => {
    expect(html).toContain('aria-label="Remove pptx"');
    expect(html).not.toContain('aria-label="Remove oculus-library"');
    expect(html).toContain('aria-label="Use pptx in Oculus chats"');
  });

  test("the toolbar has no Add skill button", () => {
    expect(html).not.toMatch(/<button[^>]*>(?:(?!<\/button>).)*Add skill(?:(?!<\/button>).)*<\/button>/);
  });
});

describe("updates on an installed row", () => {
  const pptx = {
    ...EXTRAS.skills[0],
    name: "pptx",
    group: "installed" as const,
    installed: { source: "anthropics/skills", commit: "a3f9c21d0e4b", installedAt: "2026-12-02T09:30:00Z", updatedAt: null },
  };
  const row = (update: Parameters<typeof SkillRow>[0]["update"]) =>
    renderToStaticMarkup(
      <TooltipProvider>
        <SkillRow skill={pptx} on onSwitch={() => {}} onOpen={() => {}} onRemove={async () => {}} update={update} onUpdate={() => {}} />
      </TooltipProvider>,
    );
  const base = { name: "pptx", commit: "a3f9c21d0e4b", latestCommit: "9d0e4b1a2b3c", reason: null, reviewId: null };

  test("an available update is a hint and an Update pill before the trash", () => {
    const html = row({ ...base, status: "available", reviewId: "u1" });
    expect(html).toContain("Update available");
    expect(html.indexOf('aria-label="Update pptx"')).toBeLessThan(html.indexOf('aria-label="Remove pptx"'));
  });

  test("a gone or failed check says why on the row", () => {
    const html = row({ ...base, status: "gone", reason: "The repository is private or no longer exists." });
    expect(html).toContain("The repository is private or no longer exists.");
    expect(html).not.toContain("Update available");
    expect(html).not.toContain('aria-label="Update pptx"');
  });

  test("a current skill shows nothing new", () => {
    const html = row({ ...base, status: "current" });
    expect(html).not.toContain("Update available");
  });
});
