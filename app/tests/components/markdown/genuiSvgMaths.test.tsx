import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import { repairPrefix } from "@/components/markdown/genui/repair";

const dom = parseHTML("<!doctype html><html><body></body></html>");
const globals = {
  window: dom.window,
  document: dom.document,
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  Text: dom.window.Text,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

let sanitize: typeof import("@/components/markdown/genui/sanitize").sanitize;
let morph: typeof import("@/components/markdown/genui/morph").morph;
let BlockRuntime: typeof import("@/components/markdown/genui/runtime").BlockRuntime;

beforeAll(async () => {
  Object.assign(globalThis, globals);
  ({ sanitize } = await import("@/components/markdown/genui/sanitize"));
  ({ morph } = await import("@/components/markdown/genui/morph"));
  ({ BlockRuntime } = await import("@/components/markdown/genui/runtime"));
});

afterAll(() => {
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

function sanitizeDom(markup: string, prefix = "s1"): HTMLDivElement {
  const host = document.createElement("div");
  host.append(sanitize(markup, prefix));
  return host;
}

describe("SVG <text> and <tspan> $…$ maths conversion", () => {
  test("converts Greek letters, kets, bras and common operators/symbols", () => {
    const host = sanitizeDom(
      `<svg viewBox="0 0 200 100">` +
        `<text>$\\theta, \\varphi, \\phi, \\psi, \\pi, \\Omega$</text>` +
        `<text>$|0\\rangle$, $|+\\rangle$, $|-\\rangle$, $\\langle\\psi|\\phi\\rangle$, $\\lvert 1\\rvert$</text>` +
        `<text>$\\left|\\psi\\right\\rangle$</text>` +
        `<text>$a \\pm b \\cdot c \\times d \\to \\infty$</text>` +
        `<text>$\\theta = 60^\\circ$ and $90^{\\circ}$ and $45\\degree$</text>` +
        `<text>$1/\\sqrt{2}$ and $\\sqrt x$ and $\\hat{z}, \\vec{r}, \\bar{x}$</text>` +
        `<text>$\\cos(\\theta) \\le 1, \\mathbf{v} \\in \\mathbb{R}$</text>` +
        `</svg>`,
    );
    const texts = Array.from(host.querySelectorAll("svg text"));
    expect(texts[0].textContent).toBe("θ, φ, ϕ, ψ, π, Ω");
    expect(texts[1].textContent).toBe("|0⟩, |+⟩, |−⟩, ⟨ψ|ϕ⟩, |1|");
    expect(texts[2].textContent).toBe("|ψ⟩");
    expect(texts[3].textContent).toBe("a ± b · c × d → ∞");
    expect(texts[4].textContent).toBe("θ = 60° and 90° and 45°");
    expect(texts[5].textContent).toBe("1/√2 and √x and z\u0302, r\u20D7, x\u0304");
    expect(texts[6].textContent).toBe("cos(θ) ≤ 1, v ∈ ℝ");
    expect(texts[6].querySelector("tspan")?.getAttribute("font-weight")).toBe("700");
    expect(host.querySelector(".genui-math")).toBeNull();
  });

  test("renders subscripts and superscripts as <tspan> with baseline-shift and scaled non-compounding font-size", () => {
    const host = sanitizeDom(
      `<svg class="cir" viewBox="0 0 200 100">` +
        `<text>$\\theta_B$</text>` +
        `<text class="st">$x_{i+1}^2$</text>` +
        `<text font-size="20">$e^{i\\varphi_B}$</text>` +
        `<text><tspan>$P_{\\text{max}}$</tspan></text>` +
        `</svg>`,
    );
    const texts = Array.from(host.querySelectorAll("svg text"));

    expect(texts[0].textContent).toBe("θB");
    const sub0 = texts[0].querySelector("tspan")!;
    expect(sub0.getAttribute("baseline-shift")).toBe("sub");
    expect(sub0.getAttribute("font-size")).toBe("9.36px");
    expect(sub0.textContent).toBe("B");

    expect(texts[1].textContent).toBe("xi+12");
    const scripts1 = Array.from(texts[1].querySelectorAll("tspan"));
    expect(scripts1.map((t) => [t.getAttribute("baseline-shift"), t.getAttribute("font-size"), t.textContent])).toEqual([
      ["sub", "8.28px", "i+1"],
      ["super", "8.28px", "2"],
    ]);

    expect(texts[2].textContent).toBe("eiφB");
    const outerSup = texts[2].querySelector("tspan")!;
    expect(outerSup.getAttribute("baseline-shift")).toBe("super");
    expect(outerSup.getAttribute("font-size")).toBe("14.4");
    const innerSub = outerSup.querySelector("tspan")!;
    expect(innerSub.getAttribute("baseline-shift")).toBe("sub");
    expect(innerSub.getAttribute("font-size")).toBe("10.37");
    expect(innerSub.textContent).toBe("B");

    expect(texts[3].textContent).toBe("Pmax");
    const nestedSub = texts[3].querySelector("tspan tspan")!;
    expect(nestedSub.getAttribute("baseline-shift")).toBe("sub");
    expect(nestedSub.textContent).toBe("max");
  });

  test("falls back to raw TeX without $ delimiters for unsupported constructs without throwing or dropping text", () => {
    const cases: [string, string][] = [
      [`$\\frac{1}{\\sqrt{2}}$`, `\\frac{1}{\\sqrt{2}}`],
      [`$\\sum_{i=1}^n x_i$`, `\\sum_{i=1}^n x_i`],
      [`$\\int_0^1 f(x)\\,dx$`, `\\int_0^1 f(x)\\,dx`],
      [`$\\begin{pmatrix} 1 \\\\ 0 \\end{pmatrix}$`, `\\begin{pmatrix} 1 \\\\ 0 \\end{pmatrix}`],
      [`$\\unknowncmd{x}$`, `\\unknowncmd{x}`],
      [`$x_{unclosed$`, `x_{unclosed`],
      [`$x_$`, `x_`],
      [`$\\sqrt[3]{x}$`, `\\sqrt[3]{x}`],
      [`$\\sqrt{a+b}$`, `\\sqrt{a+b}`],
    ];
    for (const [tex, expected] of cases) {
      const host = sanitizeDom(`<svg><text>Label: ${tex}</text></svg>`);
      const text = host.querySelector("svg text")!;
      expect(text.textContent).toBe(`Label: ${expected}`);
      expect(text.querySelector("tspan")).toBeNull();
    }
  });

  test("keeps unclosed $, prices, escaped dollars, code/kbd and non-text SVG elements literal", () => {
    const host = sanitizeDom(
      `<svg>` +
        `<title>$\\theta_B$</title>` +
        `<desc>$\\alpha$</desc>` +
        `<text>Unclosed $\\theta_B</text>` +
        `<text>Costs $5 and $10</text>` +
        `<text>Escaped \\$5</text>` +
        `</svg>` +
        `<code>$\\theta_B$</code><kbd>$\\theta_B$</kbd>`,
    );
    expect(host.querySelector("svg title")?.textContent).toBe("$\\theta_B$");
    expect(host.querySelector("svg desc")?.textContent).toBe("$\\alpha$");
    const texts = Array.from(host.querySelectorAll("svg text"));
    expect(texts[0].textContent).toBe("Unclosed $\\theta_B");
    expect(texts[1].textContent).toBe("Costs $5 and $10");
    expect(texts[2].textContent).toBe("Escaped $5");
    expect(host.querySelector("code")?.textContent).toBe("$\\theta_B$");
    expect(host.querySelector("kbd")?.textContent).toBe("$\\theta_B$");
  });

  test("handles inequalities and streaming prefixes cleanly without leaking raw $ or breaking tags", () => {
    const full = `<svg viewBox="0 0 100 40"><text x="10" y="20">$x<y$ and $\\theta_B = 60^\\circ$</text></svg>`;
    const host = sanitizeDom(full);
    const text = host.querySelector("svg text")!;
    expect(text.textContent).toBe("x<y and θB = 60°");
    expect(text.querySelector("tspan")?.textContent).toBe("B");

    // Trailing unclosed $ in <svg><text> is held back during streaming, finalised once </text> closes it.
    expect(repairPrefix(`<svg><text>$\\theta_B`)).toBe(`<svg><text>`);
    expect(repairPrefix(`<svg><text>$5</text></svg>`)).toBe(`<svg><text>$5</text></svg>`);
    expect(repairPrefix(`<svg><desc>$5`)).toBe(`<svg><desc>$5`);

    for (let len = 1; len <= full.length; len++) {
      const repaired = repairPrefix(full.slice(0, len));
      const h = sanitizeDom(repaired);
      const t = h.querySelector("svg text");
      if (t) expect(t.textContent).not.toContain("$");
    }
  });

  test("is idempotent across re-sanitise and keeps DOM identity across morph without flicker", () => {
    const markup =
      `<svg class="cir" viewBox="0 0 200 100">` +
      `<text x="10" y="20">$\\theta_B = 60^\\circ$</text>` +
      `<text x="10" y="40">$|0\\rangle \\to |+\\rangle$</text>` +
      `</svg>`;
    const first = sanitizeDom(markup, "p1");
    const second = sanitizeDom(first.innerHTML, "p1");
    expect(second.innerHTML).toBe(first.innerHTML);

    const live = document.createElement("div");
    morph(live, sanitize(markup, "p1"));
    const text0 = live.querySelectorAll("svg text")[0];
    const leadNode = text0.firstChild;
    const tspan = text0.querySelector("tspan");

    // Re-morphing with identical markup and an appended sibling keeps all earlier nodes intact.
    const extended = markup.replace("</svg>", `<text x="10" y="60">$\\pi/2$</text></svg>`);
    morph(live, sanitize(extended, "p1"));
    expect(live.querySelectorAll("svg text")[0]).toBe(text0);
    expect(live.querySelectorAll("svg text")[0].firstChild).toBe(leadNode);
    expect(live.querySelectorAll("svg text")[0].querySelector("tspan")).toBe(tspan);
    expect(live.querySelectorAll("svg text")[2].textContent).toBe("π/2");
  });

  test("prevents element or attribute injection through converter and enforces closed baseline-shift grammar", () => {
    const rawPayloads = [
      `<svg><text>$\\theta_{<script>window.__pwned=1</script>}$</text></svg>`,
      `<svg><text>$\\theta_{<img src=x onerror=1>}$</text></svg>`,
      `<svg><text>$\\text{<svg onload=1>}$</text></svg>`,
      `<svg><text>$\\frac{<script>alert(1)</script>}{2}$</text></svg>`,
      `<svg><text>$\\mathbf{<a href="javascript:alert(1)">x</a>}$</text></svg>`,
    ];
    for (const payload of rawPayloads) {
      const host = sanitizeDom(payload);
      expect(host.querySelector("script")).toBeNull();
      expect(host.querySelector("img")).toBeNull();
      expect(host.querySelector("a")).toBeNull();
      for (const el of Array.from(host.querySelectorAll("*"))) {
        for (const attr of Array.from(el.attributes)) {
          expect(attr.name.toLowerCase().startsWith("on")).toBe(false);
          expect(attr.name.toLowerCase()).not.toBe("href");
        }
      }
    }

    // Decoded angle brackets reaching svgMathify directly (DOM APIs only, never innerHTML).
    const decodedPayloads = [
      `<svg><text>$\\theta_{&lt;script&gt;alert(1)&lt;/script&gt;}$</text></svg>`,
      `<svg><text>$\\text{&lt;svg onload=1&gt;}$</text></svg>`,
      `<svg><text>$\\frac{&lt;img src=x onerror=1&gt;}{2}$</text></svg>`,
    ];
    for (const payload of decodedPayloads) {
      const host = sanitizeDom(payload);
      expect(host.querySelector("script")).toBeNull();
      expect(host.querySelector("img")).toBeNull();
      expect(host.querySelectorAll("svg")).toHaveLength(1);
      expect(host.querySelector("svg text")?.textContent).toContain("<");
    }

    const shiftHost = sanitizeDom(
      `<svg><text>` +
        `<tspan baseline-shift="sub">ok1</tspan>` +
        `<tspan baseline-shift="SUPER">ok2</tspan>` +
        `<tspan baseline-shift="baseline">ok3</tspan>` +
        `<tspan baseline-shift="50%">bad1</tspan>` +
        `<tspan baseline-shift="10px">bad2</tspan>` +
        `<tspan baseline-shift="sub;fill:url(http://127.0.0.1/hit)">bad3</tspan>` +
        `<tspan baseline-shift="sub\x00">bad4</tspan>` +
        `</text></svg>`,
    );
    const tspans = Array.from(shiftHost.querySelectorAll("tspan"));
    expect(tspans[0].getAttribute("baseline-shift")).toBe("sub");
    expect(tspans[1].getAttribute("baseline-shift")).toBe("super");
    expect(tspans[2].getAttribute("baseline-shift")).toBe("baseline");
    expect(tspans[3].hasAttribute("baseline-shift")).toBe(false);
    expect(tspans[4].hasAttribute("baseline-shift")).toBe(false);
    expect(tspans[5].hasAttribute("baseline-shift")).toBe(false);
    expect(tspans[6].hasAttribute("baseline-shift")).toBe(false);
  });

  test("the brief's discrete scrub example renders SVG maths, KaTeX captions and a host step rail", () => {
    const brief = readFileSync(new URL("../../../src-tauri/templates/HARNESS.template.md", import.meta.url), "utf8");
    const examples = [...brief.matchAll(/```ui\n([\s\S]*?)\n```/g)].map((m) => m[1]);
    expect(examples).toHaveLength(3);

    const scrubExample = examples[2];
    const root = document.createElement("div");
    morph(root, sanitize(scrubExample, "ex3"));

    const svgTexts = Array.from(root.querySelectorAll("svg text")).map((t) => t.textContent);
    expect(svgTexts).toEqual(["|0⟩", "|1⟩", "|+⟩", "θB", "|ψ⟩", "π/2"]);
    expect(root.querySelector("svg tspan")?.getAttribute("baseline-shift")).toBe("sub");
    for (const t of Array.from(root.querySelectorAll("svg text"))) {
      expect(t.textContent).not.toContain("$");
    }

    const captions = Array.from(root.querySelectorAll("p.g-cap"));
    expect(captions).toHaveLength(3);
    for (const cap of captions) {
      expect(cap.querySelectorAll("[data-tex]").length).toBeGreaterThan(0);
      expect(cap.querySelector(".katex-error")).toBeNull();
    }

    const rt = new BlockRuntime(root);
    rt.apply();
    expect(root.querySelector("[data-scrub] .g-rail")).not.toBeNull();
    expect(captions[0].hasAttribute("data-off")).toBe(false);
    expect(captions[1].hasAttribute("data-off")).toBe(true);
    expect(captions[2].hasAttribute("data-off")).toBe(true);
    rt.destroy();
  });
});
