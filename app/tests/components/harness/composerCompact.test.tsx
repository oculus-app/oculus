import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "@/components/ui/tooltip";

// The composer's import graph reaches modules that listen on `window` and
// `document` at load; they get inert stand-ins for the import, then the
// globals go back so no other test sees a half DOM.
const globals = globalThis as { window?: unknown; document?: unknown };
const before = { window: globals.window, document: globals.document };
const inert = { addEventListener: () => {}, removeEventListener: () => {} };
globals.window ??= inert;
globals.document ??= { ...inert, documentElement: { style: {} } };
const { Composer } = await import("@/components/harness/composer/Composer");
Object.assign(globals, before);

const noop = () => {};
const HINT = "Ask about COMP30022. @ files, / skills";

// Server rendering reads the stores' initial state and has no focus; a
// compact box has one shape whatever it holds, so the markup is all there is.
function render(compact: boolean, running = false) {
  return renderToStaticMarkup(
    <TooltipProvider>
      <Composer
        compact={compact}
        draftKey="new:overview:1"
        provider="claude"
        model="opus"
        reasoning="high"
        subjects={[]}
        subjectId={1}
        running={running}
        usage={null}
        rateLimits={[{ label: "5h", used_percent: 40, resets_at: null }]}
        onProvider={noop}
        onModel={noop}
        onReasoning={noop}
        onSend={noop}
        onStop={noop}
        placeholder={HINT}
      />
    </TooltipProvider>,
  );
}

const usageRing = 'viewBox="0 0 18 18"';

test("a compact box is one bar: +, hint, the settings button, mic and send", () => {
  const html = render(true);
  expect(html).toContain("rounded-2xl");
  // Its controls are a 32px row: the bar is 44px on one line.
  expect(html).toMatch(/data-size="icon-sm"[^>]*aria-label="Insert"/);
  expect(html).toMatch(/data-size="icon-sm"[^>]*aria-label="Send message"/);
  expect(html).toContain(`data-placeholder="${HINT}"`);
  // The hint is cut to one line rather than wrapping the bar.
  expect(html).toContain(`data-one-line="true"`);
  // The settings button stands in for the control row and still names the model.
  expect(html).toMatch(/aria-label="Settings — Claude Code · opus"/);
  expect(html).not.toContain('aria-label="Model and reasoning"');
  expect(html).not.toContain(">opus<");
  expect(html).not.toContain(usageRing);
  expect(html).toContain('aria-label="Dictate message"');
  // + sits before the text and the right controls come after it, held at the bar's bottom edge.
  expect(html).toContain("items-end");
  expect(html.indexOf("data-insert-menu")).toBeLessThan(html.indexOf("data-composer-editor"));
  expect(html.indexOf("data-composer-editor")).toBeLessThan(html.indexOf("aria-label=\"Settings"));
});

test("a running compact bar keeps Send's slot beside Stop, disabled while the box is empty", () => {
  const html = render(true, true);
  const stop = html.indexOf('aria-label="Stop generation"');
  const main = html.search(/<button[^>]*aria-label="Queue message"/);
  expect(stop).toBeGreaterThan(-1);
  expect(main).toBeGreaterThan(stop);
  expect(html).toMatch(/data-size="icon-sm"[^>]*aria-label="Stop generation"/);
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Queue message"/);
});

test("a box without compact is unchanged: always the full composer", () => {
  const html = render(false);
  expect(html).not.toContain("rounded-[17px]");
  expect(html).not.toContain('aria-label="Settings');
  expect(html).toContain(">opus<");
  expect(html).toContain(usageRing);
});
