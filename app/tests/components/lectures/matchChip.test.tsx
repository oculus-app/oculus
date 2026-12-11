import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MatchChip } from "@/components/lectures/MatchChip";

// The row under the dock's tabs in a narrow side panel: Back to match and ×
// always show, the phrase takes what is left, and the range goes first.

const noop = () => {};
const html = renderToStaticMarkup(
  <MatchChip mark={{ from: 1289, to: 1352, phrase: "rectangular region", seq: 1 }} onBack={noop} onClear={noop} />,
);

describe("the match chip", () => {
  test("is its own container, so it measures the dock, not the window", () => {
    expect(html).toContain("@container/match");
  });

  test("hides the range below 24rem and shows it from there", () => {
    expect(html).toMatch(/class="hidden [^"]*@\[24rem\]\/match:inline"[^>]*>· 21:29/);
  });

  test("keeps Back to match and × from shrinking; the phrase truncates", () => {
    expect(html).toMatch(/class="shrink-0 whitespace-nowrap[^"]*">Back to match</);
    expect(html).toContain('aria-label="Clear match marking"');
    expect(html).toMatch(/class="min-w-0 truncate font-medium"[^>]*>Matched: rectangular region</);
  });
});
