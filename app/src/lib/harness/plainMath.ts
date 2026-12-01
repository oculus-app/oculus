/**
 * TeX as one line of plain text, for the places that cannot draw maths: a
 * sidebar preview, a search snippet. Common commands become their symbols;
 * the rest lose their backslash and braces, so no source shows.
 */
const SYMBOLS: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η",
  theta: "θ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ",
  phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ",
  Lambda: "Λ", Pi: "Π", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  infty: "∞", to: "→", rightarrow: "→", leftarrow: "←", Rightarrow: "⇒", iff: "⇔", cdot: "·",
  times: "×", pm: "±", leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠", ne: "≠", approx: "≈",
  in: "∈", sum: "∑", prod: "∏", int: "∫", partial: "∂", nabla: "∇", ldots: "…", dots: "…",
};
const SUPERSCRIPT: Record<string, string> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
  "+": "⁺", "-": "⁻", n: "ⁿ",
};
const POWER = /\^(?:\{([^{}]*)\}|(\w))/g;
const FRACTION = /\\d?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g;
const ROOT = /\\sqrt\s*\{([^{}]*)\}/g;

/** One maths span (without its delimiters) as text. */
export function plainMath(tex: string): string {
  // Powers first: their braces would stop a root or fraction around them.
  let text = tex.replace(POWER, (_, braced: string | undefined, bare: string | undefined) => {
    const power = braced ?? bare ?? "";
    return [...power].every((c) => c in SUPERSCRIPT) ? [...power].map((c) => SUPERSCRIPT[c]).join("") : `^(${power})`;
  });
  // Nested fractions and roots resolve from the inside out.
  for (let i = 0; i < 4; i++) {
    const next = text.replace(FRACTION, "($1)/($2)").replace(ROOT, "√($1)");
    if (next === text) break;
    text = next;
  }
  return text
    .replace(/\\(?:displaystyle|textstyle|left|right|limits|big|Big|bigg|Bigg)\b\s*/g, "")
    .replace(/\\[,;:!]|\\quad|\\qquad/g, " ")
    .replace(/_\{([^{}]*)\}/g, "_$1")
    // A command's own trailing space is syntax: a symbol drops it, a name keeps it.
    .replace(/\\([A-Za-z]+)(\s?)/g, (_, name: string, space: string) => (SYMBOLS[name] ?? name + space))
    .replace(/\\(.)/g, "$1")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** `text` with each maths span (`$$…$$`, `$…$`, `\(…\)`, `\[…\]`) as plain text. */
export function plainMathIn(text: string): string {
  return text
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, tex: string) => plainMath(tex))
    .replace(/\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/g, (_, a: string | undefined, b: string | undefined) => plainMath(a ?? b ?? ""))
    .replace(/(?<![\\$\d])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g, (_, tex: string) => plainMath(tex));
}
