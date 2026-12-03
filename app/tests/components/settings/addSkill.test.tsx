import { describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";

import type { ReviewSkill, SkillReview } from "@/lib/harness/extras";
import { Dialog } from "@/components/ui/dialog";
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
const { LinkStep } = await import("@/components/settings/skills/add/LinkStep");
const { PickStep } = await import("@/components/settings/skills/add/PickStep");
const { ReviewStep } = await import("@/components/settings/skills/add/ReviewStep");
const { SearchResults } = await import("@/components/settings/skills/add/SearchResults");
if (bare) for (const key of ["window", "document"]) delete (globalThis as Record<string, unknown>)[key];

function skill(name: string, more: Partial<ReviewSkill> = {}): ReviewSkill {
  return {
    name,
    description: `Does ${name}. More.`,
    rel: `skills/${name}`,
    skillMd: `/state/tmp/skill-review/r1/skills/${name}/SKILL.md`,
    files: [{ rel: "SKILL.md", size: 9626, script: false }],
    clash: null,
    picked: false,
    ...more,
  };
}

const REVIEW: SkillReview = {
  id: "r1",
  source: { owner: "anthropics", repo: "skills", ref: null, path: null, skill: null },
  commit: "a3f9c21d0e4b5c6a7f8e9d0c1b2a3f4e5d6c7b8a",
  skills: [
    skill("docx"),
    skill("pdf", { clash: "installed" }),
    skill("pptx", {
      picked: true,
      files: [
        { rel: "SKILL.md", size: 9626, script: false },
        { rel: "scripts/thumbnail.py", size: 15360, script: true },
        { rel: "scripts/html2pptx.js", size: 38912, script: true },
      ],
    }),
  ],
  auditUrl: "https://skills.sh/anthropics/skills",
};

const inDialog = (node: React.ReactNode) =>
  renderToStaticMarkup(
    <TooltipProvider>
      <Dialog open>{node}</Dialog>
    </TooltipProvider>,
  );

describe("link step", () => {
  const link = (text: string, error: string | null = null, busy = false) =>
    inDialog(
      <LinkStep
        text={text}
        onText={() => {}}
        error={error}
        busy={busy}
        onContinue={() => {}}
        onCancel={() => {}}
        onPickLink={() => {}}
      />,
    );

  test("Continue waits for something plausible", () => {
    expect(link("")).toMatch(/<button[^>]*disabled=""[^>]*>Continue<\/button>/);
    expect(link("anthropics/skills")).toMatch(/<button(?![^>]*disabled="")[^>]*>Continue<\/button>/);
  });

  test("the accepted forms are listed under the field", () => {
    expect(link("")).toContain("owner/repo, a github.com link, a skills.sh link");
  });

  test("a refusal is said inline, the field marked", () => {
    const html = link("anthropics/skills", "This repository is private or does not exist");
    expect(html).toContain("This repository is private or does not exist");
    expect(html).toContain('aria-invalid="true"');
  });

  test("fetching shows the button busy", () => {
    expect(link("anthropics/skills", null, true)).toContain("Reading…");
  });
});

describe("pick step", () => {
  const html = inDialog(
    <PickStep
      review={REVIEW}
      picked={new Set(["pptx"])}
      onToggle={() => {}}
      onBack={() => {}}
      onReview={() => {}}
    />,
  );

  test("a tick each, the taken name said, and the count on the button", () => {
    expect(html.match(/role="checkbox"/g)?.length).toBe(3);
    expect(html).toContain("· already installed");
    expect(html).toContain(">Review 1 skill<");
  });
});

describe("review step", () => {
  const pptx = REVIEW.skills[2];
  const review = (picks: ReviewSkill[], at = 0, problems = new Map<string, string>()) =>
    inDialog(
      <ReviewStep
        review={REVIEW}
        picks={picks}
        at={at}
        onAt={() => {}}
        names={new Map([["pdf", "pdf-2"]])}
        problems={problems}
        onName={() => {}}
        busy={false}
        error={null}
        onBack={() => {}}
        onInstall={() => {}}
      />,
    );

  test("where it comes from and the commit it stays at", () => {
    const html = review([pptx]);
    expect(html).toContain("Install pptx?");
    expect(html).toContain("a3f9c21");
    expect(html).toContain("It stays at this version until you update it.");
    expect(html).toContain("3 files · 62 KB");
  });

  test("its scripts are counted in a warning, with the audit link", () => {
    const html = review([pptx]);
    expect(html).toContain("This skill has <span class=\"tabular-nums\">2</span> scripts.");
    expect(html).toContain("Audits on skills.sh");
    expect(html).toMatch(/>Install<\/button>/);
  });

  test("several picks step through to Install", () => {
    const first = review([REVIEW.skills[1], pptx], 0);
    expect(first).toMatch(/>Next<\/button>/);
    const last = review([REVIEW.skills[1], pptx], 1);
    expect(last).toContain("Install 2 skills");
  });

  test("a taken name asks for another, and a bad one blocks Install", () => {
    const html = review([REVIEW.skills[1]], 0, new Map([["pdf", "Use lowercase letters, digits and single hyphens between them."]]));
    expect(html).toContain("Install as");
    expect(html).toContain('value="pdf-2"');
    expect(html).toContain("Use lowercase letters, digits and single hyphens between them.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Install<\/button>/);
  });
});

describe("search results", () => {
  const results = [
    { name: "pptx", source: "anthropics/skills", installs: 12_400, url: "https://skills.sh/anthropics/skills/pptx" },
    { name: "pptx-lite", source: "someone/decks", installs: null, url: "https://skills.sh/someone/decks/pptx-lite" },
  ];
  const render = (search: Parameters<typeof SearchResults>[0]["search"], active = -1) =>
    renderToStaticMarkup(<SearchResults search={search} active={active} onActive={() => {}} onPick={() => {}} />);

  test("rows name the skill, its repository and its installs", () => {
    const html = render({ kind: "done", query: "pptx", results }, 0);
    expect(html).toContain('role="listbox"');
    expect(html).toContain("anthropics/skills");
    expect(html).toContain("12.4K installs");
    expect(html).toMatch(/role="option" aria-selected="true"[^>]*>.*?pptx/);
  });

  test("none is said plainly", () => {
    expect(render({ kind: "done", query: "zzz", results: [] })).toContain("No skills match “zzz”.");
  });

  test("a failure offers skills.sh itself", () => {
    const html = render({ kind: "failed", query: "pptx" });
    expect(html).toContain("Search is unavailable.");
    expect(html).toMatch(/<a href="https:\/\/skills\.sh"[^>]*>Open skills\.sh/);
  });

  test("idle shows nothing", () => {
    expect(render({ kind: "idle" })).toBe("");
  });
});
