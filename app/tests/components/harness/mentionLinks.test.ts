import { describe, expect, test } from "bun:test";

import { linkChunks, type Chunk } from "@/components/harness/mentions/chunks";

const text = (t: string): Chunk => ({ kind: "text", text: t });
const link = (raw: string): Chunk => ({ kind: "link", raw });

describe("linkChunks", () => {
  test("a keystroke mid-word draws no new link", () => {
    const chunks = [text("see https://example.com")];
    expect(linkChunks(chunks, "typed")).toEqual(chunks);
    expect(linkChunks([text("see https://example.com ")], "settled")).toEqual([text("see "), link("https://example.com"), text(" ")]);
  });

  test("typing into a link splits off what is not part of it", () => {
    expect(linkChunks([link("https://example.com,")], "typed")).toEqual([link("https://example.com"), text(",")]);
    expect(linkChunks([link("https://example.com eee")], "typed")).toEqual([link("https://example.com"), text(" eee")]);
  });

  test("a link edited until it is no longer one is prose", () => {
    expect(linkChunks([text("a "), link("https:/")], "typed")).toEqual([text("a "), text("https:/")]);
  });
});
