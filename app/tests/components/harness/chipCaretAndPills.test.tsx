import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { chunksText, dropSkill, insertAt, normalize, pasteAt, type Chunk } from "@/components/harness/mentions/chunks";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useSkillStore } from "@/stores/chat/skillStore";

const globals = globalThis as { window?: unknown; document?: unknown };
const before = { window: globals.window, document: globals.document };
const inert = { addEventListener: () => {}, removeEventListener: () => {} };
globals.window ??= inert;
globals.document ??= { ...inert, documentElement: { style: {} } };
const { SkillPills } = await import("@/components/harness/composer/SkillPills");
const { Composer, skillsInText } = await import("@/components/harness/composer/Composer");
Object.assign(globals, before);

const text = (t: string): Chunk => ({ kind: "text", text: t });
const skill = (name: string): Chunk => ({ kind: "skill", name });
const chip = (path: string): Chunk => ({ kind: "chip", path });
const att = (path: string): Chunk => ({ kind: "attachment", path });

describe("chip edits", () => {
  test("normalize joins text runs and drops empty ones, chips untouched", () => {
    expect(normalize([text("a"), text(""), text("b"), skill("oculus-studio"), text("")])).toEqual([text("ab"), skill("oculus-studio")]);
  });

  test("dropSkill removes the skill chip and closes its surrounding space", () => {
    const solo = [skill("oculus-studio"), text(" ")];
    const cleared = dropSkill(solo, "oculus-studio", chunksText(solo).length);
    expect(cleared.chunks).toEqual([]);
    expect(cleared.caret).toBe(0);

    const prefixed = [skill("oculus-studio"), text(" explain RSA")];
    const after = dropSkill(prefixed, "oculus-studio", chunksText(prefixed).length);
    expect(chunksText(after.chunks)).toBe("explain RSA");
    expect(after.caret).toBe("explain RSA".length);

    const trailing = [text("explain RSA "), skill("oculus-studio")];
    const trimmed = dropSkill(trailing, "oculus-studio", chunksText(trailing).length);
    expect(chunksText(trimmed.chunks)).toBe("explain RSA");
    expect(trimmed.caret).toBe("explain RSA".length);
  });

  test("insertAt splits before a chip at its exact start", () => {
    const lead = insertAt([skill("oculus-studio")], 0, [att("./attachments/a.png")]);
    expect(lead.chunks.filter((c) => c.kind !== "text")).toEqual([att("./attachments/a.png"), skill("oculus-studio")]);
    expect(chunksText(lead.chunks)).toBe("`./attachments/a.png` /oculus-studio");
  });

  test("pasteAt keeps a pasted chip a space from the chips and words it lands against", () => {
    const between = pasteAt([skill("oculus-studio"), chip("courses/M/a.md")], "/oculus-studio".length, [att("./attachments/a.png")]);
    expect(between.chunks.filter((c) => c.kind !== "text")).toEqual([
      skill("oculus-studio"),
      att("./attachments/a.png"),
      chip("courses/M/a.md"),
    ]);
    expect(chunksText(between.chunks)).toBe("/oculus-studio `./attachments/a.png` `courses/M/a.md`");
    expect(between.caret).toBe("/oculus-studio `./attachments/a.png` ".length);

    const words = pasteAt([text("see")], 3, [chip("courses/M/a.md"), text("now")]);
    expect(chunksText(words.chunks)).toBe("see `courses/M/a.md`now");
    const spaced = pasteAt([text("see ")], 4, [text("plain")]);
    expect(chunksText(spaced.chunks)).toBe("see plain");
  });
});

describe("SkillPills active state", () => {
  test("renders Make a video as pressed and brand-tinted when active in the composer", () => {
    const prev = useSkillStore.getState().names;
    useSkillStore.setState({ names: new Set(["oculus-studio"]) });
    try {
      const inactive = renderToStaticMarkup(
        <TooltipProvider>
          <SkillPills active={[]} onToggle={() => {}} />
        </TooltipProvider>,
      );
      expect(inactive).toContain('aria-pressed="false"');
      expect(inactive).toContain("Make a video");
      expect(inactive).not.toContain("Make a widget");
      expect(inactive).not.toContain("bg-brand-muted");

      const active = renderToStaticMarkup(
        <TooltipProvider>
          <SkillPills active={["oculus-studio"]} onToggle={() => {}} />
        </TooltipProvider>,
      );
      expect(active).toContain('aria-pressed="true"');
      expect(active).toContain("bg-brand-muted");
      expect(active).toContain("text-brand");
    } finally {
      useSkillStore.setState({ names: prev });
    }
  });

  test("Composer reserves a fixed-height top bar for skill pills and omits empty studio feedback", () => {
    const noop = () => {};
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Composer
          draftKey="test:skill-swap"
          studioStyle
          skillPills
          provider="claude"
          model="opus"
          reasoning="high"
          subjects={[]}
          subjectId={null}
          running={false}
          usage={null}
          rateLimits={[]}
          onProvider={noop}
          onModel={noop}
          onReasoning={noop}
          onSend={noop}
          onStop={noop}
        />
      </TooltipProvider>,
    );
    expect(html).toContain("h-8 min-h-8");
    expect(html).toContain("flex-nowrap");
    expect(html).toContain("Make a video");
    expect(html.indexOf("Make a video")).toBeLessThan(html.indexOf("data-composer-editor"));
    expect(html).not.toContain('aria-label="Video style"');
    expect(html).not.toContain("text-[12px] text-destructive");
    expect(skillsInText("/oculus-studio explain RSA", new Set(["oculus-studio"]))).toEqual(["oculus-studio"]);
    expect(skillsInText("plain text", new Set(["oculus-studio"]))).toEqual([]);
  });
});
