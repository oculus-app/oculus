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
const { SkillsTab } = await import("@/components/settings/skills/SkillsTab");
const { SkillRow } = await import("@/components/settings/skills/SkillRows");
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
  view: "skills" | "mcp",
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

  test("a plugin is one closed row counting what it brings", () => {
    expect(html).toContain("2 skills · 1 MCP server · hooks");
    expect(html).toMatch(/aria-expanded="false"/);
    expect(html).not.toContain("ai-sdk");
  });

  test("an agent's note is said once, quietly", () => {
    expect(html.split("Codex wasn&#x27;t running").length - 1).toBe(1);
  });

  test("an opened plugin lists its skills by name and first sentence", () => {
    const opened = renderToStaticMarkup(
      <MemoryRouter>
        <TooltipProvider>
          <SkillsTab
            extras={EXTRAS}
            loading={false}
            error={null}
            onReload={() => {}}
            switching={NO_SWITCHING}
            installs={NO_INSTALLS}
            initialOpenPlugins={["vercel"]}
          />
        </TooltipProvider>
      </MemoryRouter>,
    );
    expect(opened).toMatch(/aria-expanded="true"/);
    expect(opened).toContain("Builds with the AI SDK.");
    expect(opened).not.toContain("Builds with the AI SDK. More.");
  });
});

describe("switches", () => {
  const html = render("skills");

  test("every row has a switch named for it, outside the row's own button", () => {
    expect(html).toContain('aria-label="Use oculus-library in Oculus chats"');
    expect(html).toContain('aria-label="Use Vercel in Oculus chats"');
    expect(html).not.toMatch(/<button[^>]*>(?:(?!<\/button>).)*<button/);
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

  test("a plugin's server shows its plugin's state, disabled", () => {
    const mcp = render("mcp");
    expect(mcp).toContain("Follow their plugin&#x27;s switch");
    expect(mcp).toMatch(/aria-label="Use Vercel in Oculus chats: on\. Follows the Vercel plugin"/);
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
    expect(html).toContain("Vercel plugin");
    expect(html).toContain("Claude account");
  });

  test("the last chat's word on each", () => {
    expect(html).toContain("Connected");
    expect(html).toContain("Needs sign-in");
    expect(html).toContain("Not used yet");
  });

  test("no servers is a plain empty state", () => {
    const none = render("mcp", { ...EXTRAS, servers: [] });
    expect(none).toContain("None of your agents has an MCP server set up.");
    expect(none).not.toContain('role="alert"');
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

  test("the toolbar offers Add skill", () => {
    expect(html).toMatch(/<button[^>]*>.*?Add skill<\/button>/);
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
