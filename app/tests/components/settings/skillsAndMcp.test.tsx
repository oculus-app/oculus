import { describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

import type { Extras } from "@/lib/harness/extras";
import { TooltipProvider } from "@/components/ui/tooltip";

// The dialog's file preview reaches the lecture player, which needs a window;
// a row only needs the dialog to exist.
mock.module("@/components/files/preview/FilePreview", () => ({ FilePreview: () => null }));
const { SkillsAndMcpView } = await import("@/components/settings/skills/SkillsAndMcpSection");
const { SkillsTab } = await import("@/components/settings/skills/SkillsTab");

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
    },
    {
      name: "notion-notes",
      description: "Writes notes to Notion. More.",
      group: "personal",
      path: null,
      agents: ["claude"],
      userInvocable: true,
      origin: "account",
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
    },
  ],
};

function render(view: "skills" | "mcp", extras: Extras | null = EXTRAS, error: string | null = null) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <TooltipProvider>
        <SkillsAndMcpView extras={extras} error={error} loading={false} onReload={() => {}} initialView={view} />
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
    expect(html).toMatch(/tabular-nums">4 skills</);
  });

  test("a row shows the first sentence, clamped to two lines and never block", () => {
    expect(html).toContain("Finds and reads coursework across every subject in the library.");
    expect(html).not.toContain("It searches slides");
    expect(html).toMatch(/class="line-clamp-2 text-\[11px\] text-muted-foreground"/);
    expect(html).not.toMatch(/line-clamp-2[^"]*\bblock\b/);
  });

  test("a skill with a folder is a button; one without says why instead", () => {
    expect(html).toMatch(/<button type="button" class="grid[^"]*"><div class="min-w-0"><div[^>]*><span[^>]*>oculus-library/);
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
          <SkillsTab extras={EXTRAS} loading={false} error={null} onReload={() => {}} initialOpenPlugins={["vercel"]} />
        </TooltipProvider>
      </MemoryRouter>,
    );
    expect(opened).toMatch(/aria-expanded="true"/);
    expect(opened).toContain("Builds with the AI SDK.");
    expect(opened).not.toContain("Builds with the AI SDK. More.");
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
