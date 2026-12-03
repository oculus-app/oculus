import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { attachmentLinks, clipLines, CLIP_LINES, notebookOf, parseNotebook, pictureBlob } from "@/lib/jupyter/notebook";

// A Jupyter notebook's JSON read into cells and outputs: every output type,
// an old notebook refused plainly, and one parse per text.

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const notebook = (cells: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: { kernelspec: { language: "python", name: "python3" } }, cells, ...extra });

const FIXTURE = notebook([
  { cell_type: "markdown", source: ["# Lab 4\n", "Least squares: $\\hat\\beta = (X^TX)^{-1}X^Ty$"], metadata: {} },
  {
    cell_type: "code",
    execution_count: 1,
    source: ["import pandas as pd\n", "df.head()"],
    outputs: [
      { output_type: "stream", name: "stdout", text: ["epoch 0\n", "epoch 1\n"] },
      { output_type: "stream", name: "stdout", text: "epoch 2\n" },
      { output_type: "stream", name: "stderr", text: "warning\n" },
      {
        output_type: "execute_result",
        execution_count: 1,
        data: { "text/html": ["<table><tr><td>1</td></tr></table>"], "text/plain": ["   a\n", "0  1"] },
        metadata: {},
      },
    ],
  },
  {
    cell_type: "code",
    execution_count: 2,
    source: "plt.plot(x)",
    outputs: [
      { output_type: "display_data", data: { "image/png": `${PNG.slice(0, 20)}\n${PNG.slice(20)}`, "text/plain": "<Figure>" }, metadata: { "image/png": { width: 432, height: 288 } } },
      { output_type: "display_data", data: { "image/svg+xml": ["<svg xmlns='http://www.w3.org/2000/svg'/>"] }, metadata: {} },
      { output_type: "display_data", data: { "image/jpeg": PNG }, metadata: {} },
      { output_type: "display_data", data: { "text/markdown": "**bold**", "text/plain": "bold" }, metadata: {} },
      { output_type: "display_data", data: { "text/latex": "\\frac{1}{2}" }, metadata: {} },
      { output_type: "display_data", data: { "application/vnd.custom+json": {}, "text/plain": "plain only" }, metadata: {} },
      { output_type: "display_data", data: { "application/javascript": "alert(1)" }, metadata: {} },
    ],
  },
  {
    cell_type: "code",
    execution_count: 3,
    source: 'df["sqft"]',
    outputs: [{ output_type: "error", ename: "KeyError", evalue: "'sqft'", traceback: ["\u001b[0;31mKeyError\u001b[0m", "KeyError: 'sqft'"] }],
  },
  { cell_type: "code", execution_count: null, source: "x = 1", outputs: [] },
  { cell_type: "raw", source: "raw text" },
  { cell_type: "unknown", source: "dropped" },
]);

describe("a notebook's cells and outputs", () => {
  const nb = parseNotebook("lab4.ipynb", FIXTURE);

  test("the kernel's language and every cell in order", () => {
    expect(nb.language).toBe("python");
    expect(nb.cells.map((c) => c.kind)).toEqual(["markdown", "code", "code", "code", "code", "raw"]);
    expect(nb.cells[0].source).toBe("# Lab 4\nLeast squares: $\\hat\\beta = (X^TX)^{-1}X^Ty$");
    expect(nb.cells.map((c) => c.count)).toEqual([null, 1, 2, 3, null, null]);
  });

  test("streams join per stream, a result keeps its HTML and plain text", () => {
    expect(nb.cells[1].outputs).toEqual([
      { type: "text", text: "epoch 0\nepoch 1\nepoch 2", stderr: false },
      { type: "text", text: "warning", stderr: true },
      { type: "html", html: "<table><tr><td>1</td></tr></table>", plain: "   a\n0  1" },
    ]);
  });

  test("pictures, markdown and LaTeX, and plain text for anything else", () => {
    const outs = nb.cells[2].outputs;
    // A retina plot keeps the width its metadata asks for.
    expect(outs[0]).toEqual({ type: "picture", mime: "image/png", data: PNG, width: 432 });
    expect(outs[1]).toEqual({ type: "picture", mime: "image/svg+xml", data: "<svg xmlns='http://www.w3.org/2000/svg'/>" });
    expect(outs[2]).toEqual({ type: "picture", mime: "image/jpeg", data: PNG });
    expect(outs[3]).toEqual({ type: "markdown", text: "**bold**" });
    expect(outs[4]).toEqual({ type: "markdown", text: "$$\n\\frac{1}{2}\n$$" });
    expect(outs[5]).toEqual({ type: "text", text: "plain only", stderr: false });
    // A script-only bundle has nothing to draw.
    expect(outs).toHaveLength(6);
  });

  test("an error keeps its traceback", () => {
    expect(nb.cells[3].outputs).toEqual([
      { type: "error", ename: "KeyError", evalue: "'sqft'", traceback: ["\u001b[0;31mKeyError\u001b[0m", "KeyError: 'sqft'"] },
    ]);
  });

  test("a picture's base64 becomes its bytes", async () => {
    const blob = pictureBlob("image/png", PNG);
    expect(blob.type).toBe("image/png");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([...bytes.slice(1, 4)].map((b) => String.fromCharCode(b)).join("")).toBe("PNG");
    expect(await pictureBlob("image/svg+xml", "<svg/>").text()).toBe("<svg/>");
  });

  test("a markdown cell's pasted pictures and their links", () => {
    const withAttachment = parseNotebook(
      "a.ipynb",
      notebook([{ cell_type: "markdown", source: "![plot](attachment:image.png)", attachments: { "image.png": { "image/png": PNG } } }]),
    );
    expect(withAttachment.cells[0].attachments).toEqual({ "image.png": { mime: "image/png", data: PNG } });
    expect(attachmentLinks("![plot](attachment:image.png) and ![b](<attachment:b.png>)")).toBe("![plot](#attachment=image.png) and ![b](#attachment=b.png)");
  });
});

describe("a notebook Oculus can't read", () => {
  test("a version 3 notebook is refused plainly", () => {
    expect(() => parseNotebook("old.ipynb", JSON.stringify({ nbformat: 3, worksheets: [] }))).toThrow(
      "This is a version 3 notebook; open it in Jupyter to upgrade it.",
    );
  });

  test("anything else that isn't one says so", () => {
    for (const broken of ["not json", "{}", '{"nbformat": 4}', "[]"]) {
      expect(() => parseNotebook("x.ipynb", broken)).toThrow("x.ipynb isn't a Jupyter notebook Oculus can read.");
    }
  });
});

describe("a big notebook is parsed once", () => {
  let parse: ReturnType<typeof spyOn> | null = null;
  afterEach(() => parse?.mockRestore());

  test("the same text again is the same notebook, with no second parse", () => {
    const big = notebook([
      { cell_type: "code", execution_count: 1, source: "plot()", outputs: [{ output_type: "display_data", data: { "image/png": "A".repeat(2_000_000) } }] },
    ]);
    parse = spyOn(JSON, "parse");
    const first = notebookOf("courses/X/big.ipynb", big);
    const again = notebookOf("courses/X/big.ipynb", big);
    expect(again).toBe(first);
    expect(parse).toHaveBeenCalledTimes(1);
    // Edited on disk: read again.
    notebookOf("courses/X/big.ipynb", big.replace("plot()", "plot(x)"));
    expect(parse).toHaveBeenCalledTimes(2);
  });
});

describe("a long output is clipped", () => {
  test("a short one shows whole, a long one its first lines", () => {
    expect(clipLines("a\nb\nc")).toEqual({ lines: ["a", "b", "c"], shown: 3 });
    const long = Array.from({ length: 220 }, (_, i) => `epoch ${i}`).join("\n");
    const { lines, shown } = clipLines(long);
    expect(lines).toHaveLength(220);
    expect(shown).toBe(CLIP_LINES);
  });
});
