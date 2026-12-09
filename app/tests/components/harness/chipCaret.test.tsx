import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { chunksText, dropSkill, insertAt, normalize, pasteAt, type Chunk } from "@/components/harness/mentions/chunks";
import { TooltipProvider } from "@/components/ui/tooltip";

const globals = globalThis as { window?: unknown; document?: unknown };
const before = { window: globals.window, document: globals.document };
const inert = { addEventListener: () => {}, removeEventListener: () => {} };
globals.window ??= inert;
globals.document ??= { ...inert, documentElement: { style: {} } };
const { Composer, skillsInText } = await import("@/components/harness/composer/Composer");
Object.assign(globals, before);

const text = (t: string): Chunk => ({ kind: "text", text: t });
const skill = (name: string): Chunk => ({ kind: "skill", name });
const chip = (path: string): Chunk => ({ kind: "chip", path });
const att = (path: string): Chunk => ({ kind: "attachment", path });

describe("chip edits", () => {
  test("normalize joins text runs and drops empty ones, chips untouched", () => {
    expect(normalize([text("a"), text(""), text("b"), skill("oculus-tutor"), text("")])).toEqual([text("ab"), skill("oculus-tutor")]);
  });

  test("dropSkill removes the skill chip and closes its surrounding space", () => {
    const solo = [skill("oculus-tutor"), text(" ")];
    const cleared = dropSkill(solo, "oculus-tutor", chunksText(solo).length);
    expect(cleared.chunks).toEqual([]);
    expect(cleared.caret).toBe(0);

    const prefixed = [skill("oculus-tutor"), text(" explain RSA")];
    const after = dropSkill(prefixed, "oculus-tutor", chunksText(prefixed).length);
    expect(chunksText(after.chunks)).toBe("explain RSA");
    expect(after.caret).toBe("explain RSA".length);

    const trailing = [text("explain RSA "), skill("oculus-tutor")];
    const trimmed = dropSkill(trailing, "oculus-tutor", chunksText(trailing).length);
    expect(chunksText(trimmed.chunks)).toBe("explain RSA");
    expect(trimmed.caret).toBe("explain RSA".length);
  });

  test("insertAt splits before a chip at its exact start", () => {
    const lead = insertAt([skill("oculus-tutor")], 0, [att("./attachments/a.png")]);
    expect(lead.chunks.filter((c) => c.kind !== "text")).toEqual([att("./attachments/a.png"), skill("oculus-tutor")]);
    expect(chunksText(lead.chunks)).toBe("`./attachments/a.png` /oculus-tutor");
  });

  test("pasteAt keeps a pasted chip a space from the chips and words it lands against", () => {
    const between = pasteAt([skill("oculus-tutor"), chip("courses/M/a.md")], "/oculus-tutor".length, [att("./attachments/a.png")]);
    expect(between.chunks.filter((c) => c.kind !== "text")).toEqual([
      skill("oculus-tutor"),
      att("./attachments/a.png"),
      chip("courses/M/a.md"),
    ]);
    expect(chunksText(between.chunks)).toBe("/oculus-tutor `./attachments/a.png` `courses/M/a.md`");
    expect(between.caret).toBe("/oculus-tutor `./attachments/a.png` ".length);

    const words = pasteAt([text("see")], 3, [chip("courses/M/a.md"), text("now")]);
    expect(chunksText(words.chunks)).toBe("see `courses/M/a.md`now");
    const spaced = pasteAt([text("see ")], 4, [text("plain")]);
    expect(chunksText(spaced.chunks)).toBe("see plain");
  });
});

describe("Composer skills", () => {
  test("a fresh composer draws no bar above the box, and finds skills typed in its text", () => {
    const noop = () => {};
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Composer
          draftKey="test:skill-swap"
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
    expect(html).toContain("data-composer-editor");
    expect(html).not.toContain("h-8 min-h-8");
    expect(skillsInText("/oculus-tutor explain RSA", new Set(["oculus-tutor"]))).toEqual(["oculus-tutor"]);
    expect(skillsInText("plain text", new Set(["oculus-tutor"]))).toEqual([]);
  });
});
