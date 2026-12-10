import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DidYouMean } from "@/components/ui/search/DidYouMean";
import { TooltipProvider } from "@/components/ui/tooltip";
import { buildVocabulary, suggestQuery } from "@/lib/search/suggest";

const vocab = buildVocabulary([["partial", 9], ["fractions", 9], ["fubini", 3, true]]);
const partial = suggestQuery("partail fractions", vocab)!;

const render = (props: Partial<React.ComponentProps<typeof DidYouMean>> = {}) =>
  renderToStaticMarkup(
    <TooltipProvider>
      <DidYouMean suggestion={partial} onUse={() => {}} {...props} />
    </TooltipProvider>,
  );

describe("DidYouMean", () => {
  test("is one button saying the whole sentence with the changed word bold", () => {
    const html = render();
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain("Did you mean");
    expect(html).toContain('<b class="font-semibold">partial</b>');
    expect(html).toContain(" fractions");
    expect(html).toContain("text-brand");
    expect(html).toContain('aria-label="Search for partial fractions instead"');
  });

  test("shows the key that also takes it", () => {
    expect(render({ hint: "tab" })).toContain("<kbd");
    expect(render()).not.toContain("<kbd");
  });

  test("a narrow container shows only the corrected words", () => {
    const html = render({ compact: true, variant: "pill" });
    expect(html).not.toContain("Did you mean");
    expect(html).toContain(">partial<");
    expect(html).toContain("rounded-full");
    expect(html).toContain('aria-label="Search for partial fractions instead"');
  });
});
