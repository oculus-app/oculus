/**
 * Plain-text snippets for search results: a page, transcript or Ed passage cut
 * to a short readable stretch around the match. Parsed pages carry markdown
 * and raw maths markup (`$f ( x )$`, `$$ \begin{array} … $$`); a result row
 * shows that as words, so the markup is cleaned first and the match ranges
 * are computed on the cleaned text.
 */

/** A highlighted stretch of {@link Snippet.text}: `start` inclusive, `end` exclusive. */
export interface SnippetRange {
  start: number;
  end: number;
}

export interface Snippet {
  text: string;
  ranges: SnippetRange[];
}

/** Commands whose braced argument is kept and whose own name is dropped. */
const WRAPPERS = new Set([
  "mathrm", "mathsf", "mathtt", "mathbf", "mathit", "mathbb", "mathcal", "mathfrak",
  "text", "textrm", "textbf", "textit", "textsf", "texttt", "tt", "operatorname",
  "boldsymbol", "bm", "textstyle", "displaystyle", "scriptstyle", "left", "right",
  "big", "Big", "bigg", "Bigg", "limits", "nolimits", "hline", "bigl", "bigr",
]);

/** Wrappers whose argument is prose: `{ d e g r e e }` is the word "degree". */
const WORD_WRAPPERS = new Set([
  "mathrm", "mathsf", "mathtt", "mathbf", "mathit", "text", "textrm", "textbf",
  "textit", "textsf", "texttt", "tt", "operatorname",
]);

const SYMBOLS: Record<string, string> = {
  longrightarrow: "→", rightarrow: "→", to: "→", Rightarrow: "⇒", Longrightarrow: "⇒",
  leftarrow: "←", longleftarrow: "←", Leftarrow: "⇐", leftrightarrow: "↔",
  Leftrightarrow: "⇔", iff: "⇔", implies: "⇒", mapsto: "↦",
  int: "∫", iint: "∬", oint: "∮", sum: "∑", prod: "∏", infty: "∞", partial: "∂",
  nabla: "∇", pm: "±", mp: "∓", cdot: "·", times: "×", div: "÷", leq: "≤", le: "≤",
  geq: "≥", ge: "≥", neq: "≠", ne: "≠", approx: "≈", equiv: "≡", sim: "∼",
  in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", cup: "∪", cap: "∩",
  forall: "∀", exists: "∃", ldots: "…", cdots: "…", dots: "…", vdots: "⋮",
  circ: "∘", ell: "ℓ", angle: "∠", degree: "°", prime: "′",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε",
  zeta: "ζ", eta: "η", theta: "θ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π",
  rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ",
  omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Pi: "Π", Sigma: "Σ",
  Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  quad: " ", qquad: " ", ",": " ", ";": " ", ":": " ", "!": "", " ": " ",
  "\\": "; ",
};

type Group = { text: string; end: number };

/** The `{…}` group opening at or after `from` (whitespace skipped), balanced. */
function readGroup(s: string, from: number): Group | null {
  let i = from;
  while (i < s.length && /\s/.test(s[i])) i++;
  if (s[i] !== "{") return null;
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === "{") depth++;
    else if (s[j] === "}" && --depth === 0) return { text: s.slice(i + 1, j), end: j + 1 };
  }
  return null;
}

const isSimple = (text: string) => /^[\w.′]+$/u.test(text);
const grouped = (text: string) => (isSimple(text) ? text : `(${text})`);

/** One scripted operand after `^` or `_`: a braced group, a command or a character. */
function readOperand(s: string, from: number): Group {
  const group = readGroup(s, from);
  if (group) return { text: renderMath(group.text).trim(), end: group.end };
  let i = from;
  while (i < s.length && /\s/.test(s[i])) i++;
  if (s[i] === "\\") {
    const name = /^\\([A-Za-z]+)/.exec(s.slice(i))?.[1];
    if (name) return { text: renderMath(s.slice(i, i + name.length + 1)).trim(), end: i + name.length + 1 };
  }
  return { text: s[i] ?? "", end: i + 1 };
}

/** TeX maths as readable text: commands become words or symbols, fractions
 *  and scripts become `a/b`, `x^2`; environments and grouping braces vanish. */
function renderMath(s: string): string {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "\\") {
      const name = /^[A-Za-z]+/.exec(s.slice(i + 1))?.[0] ?? s[i + 1] ?? "";
      i += 1 + name.length;
      if (name === "begin" || name === "end") {
        const env = readGroup(s, i);
        if (env) i = env.end;
        if (name === "begin") {
          // A column spec such as `{ r l }` belongs to the environment.
          const spec = readGroup(s, i);
          if (spec && /^[\s|lrcp\d]*$/.test(spec.text)) i = spec.end;
        }
        out += " ";
      } else if (name === "frac" || name === "dfrac" || name === "tfrac") {
        const top = readOperand(s, i);
        const bottom = readOperand(s, top.end);
        out += `${grouped(top.text)}/${grouped(bottom.text)}`;
        i = bottom.end;
      } else if (name === "sqrt") {
        const root = readGroup(s, i);
        if (root) {
          out += `√${grouped(renderMath(root.text).trim())}`;
          i = root.end;
        }
      } else if (name === "tag") {
        const tag = readGroup(s, i);
        if (tag) {
          out += ` (${renderMath(tag.text).trim()})`;
          i = tag.end;
        }
      } else if (WRAPPERS.has(name)) {
        const arg = readGroup(s, i);
        if (arg) {
          let inner = renderMath(arg.text).trim();
          if (WORD_WRAPPERS.has(name) && /^(?:[A-Za-z]\s+){2,}[A-Za-z]$/.test(inner)) {
            inner = inner.replace(/\s+/g, "");
          }
          out += ` ${inner} `;
          i = arg.end;
        }
      } else if (name in SYMBOLS) {
        out += SYMBOLS[name];
      } else {
        out += name;
      }
    } else if (c === "^" || c === "_") {
      const operand = readOperand(s, i + 1);
      out += operand.text ? `${c}${grouped(operand.text)}` : "";
      i = operand.end;
    } else if (c === "{" || c === "}" || c === "&") {
      out += " ";
      i++;
    } else if (c === "~") {
      out += " ";
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out
    .replace(/\s+/g, " ")
    .replace(/([(\[])\s+/g, "$1")
    .replace(/\s+([)\].,;:])/g, "$1")
    .replace(/(?<=[A-Za-z0-9])\s+\((?=\S)/g, "(")
    .replace(/\s*([\^_])\s*/g, "$1")
    .trim();
}

const INLINE_MATH = /\$(?=\S)([^$\n]*?\S)\$(?!\d)/g;

/** `$$…$$`, `\[…\]`, `\(…\)` and `$…$` as text. A `$` that opens before a
 *  space or closes after one stays a dollar sign (`costs $5 and $10`). */
function replaceMath(text: string): string {
  return text
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, m: string) => ` ${renderMath(m)} `)
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, m: string) => ` ${renderMath(m)} `)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, m: string) => ` ${renderMath(m)} `)
    .replace(INLINE_MATH, (_, m: string) => renderMath(m));
}

/** Markdown marks and HTML tags dropped from prose that holds no code. */
function plainMarkdown(text: string): string {
  return replaceMath(
    text
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      // A cut-off image: its tail (`…/hash.jpg)`) or its head (`![](Name…`).
      .replace(/\S*\/\S*\.\w{2,5}\)/g, " ")
      .replace(/!\[[^\]]*\]\([^)]*$/g, " ")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/<\/?[A-Za-z][A-Za-z0-9]*(?:\s[^<>]*)?\/?>/g, " "),
  )
    .replace(/^\s*(?:[-*_]\s*){3,}$/gm, " ")
    .replace(/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/gm, " ")
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?)/gm, "")
    .replace(/^\s*(?:[-*+•▶►]\s+)/gm, "")
    .replace(/(\*{1,3}|__)(?=\S)([^*_\n]*?\S)\1/g, "$2");
}

/** A backslash escape (`\_`, `\*`, `\#`) as the character it protects. */
function unescapeMarkdown(text: string): string {
  return text.replace(/\\([\\`*_{}[\]()#+\-.!|~<>$])/g, "$1");
}

/** `raw` as one line of plain text: maths rendered as words, markdown marks,
 *  HTML tags and code fences dropped, whitespace collapsed. Code keeps its
 *  characters. */
export function cleanText(raw: string): string {
  return raw
    .split(/(```[\s\S]*?```|`[^`\n]+`)/)
    .map((part, i) => {
      if (i % 2 === 0) return unescapeMarkdown(plainMarkdown(part));
      return part.replace(/^```[^\n]*\n?/, "").replace(/```$/, "").replace(/^`|`$/g, "");
    })
    .join(" ")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();
}

const escapeRegExp = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every occurrence of `words` in `text`, case-insensitive, merged and in order. */
export function findRanges(text: string, words: readonly string[]): SnippetRange[] {
  const needles = words.map((w) => w.normalize("NFKC")).filter(Boolean);
  if (!needles.length) return [];
  const pattern = new RegExp(
    [...needles].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|"),
    "gi",
  );
  return [...text.matchAll(pattern)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
}

export interface SnippetOptions {
  /** Characters kept before the first matched word. */
  lead?: number;
  /** Characters of passage at most, ellipses excluded. */
  length?: number;
}

/**
 * A short readable stretch of `raw` where the most of `words` sit together,
 * on word boundaries with `…` where it is cut, and the matched ranges within
 * it. No match leaves the start of the text and no ranges (a hit in the title
 * or in markup the cleaning removed).
 */
export function makeSnippet(raw: string, words: readonly string[], options: SnippetOptions = {}): Snippet {
  const { lead = 48, length = 200 } = options;
  const text = cleanText(raw);
  const all = findRanges(text, words);
  // The window opening just before the match that has the most distinct words
  // within reach; the earliest wins a tie.
  let anchor = 0;
  let best = -1;
  for (const r of all) {
    const from = Math.max(0, r.start - lead);
    const seen = new Set(
      all.filter((o) => o.start >= from && o.end <= from + length).map((o) => text.slice(o.start, o.end).toLowerCase()),
    );
    if (seen.size > best) {
      best = seen.size;
      anchor = r.start;
    }
  }

  let start = Math.max(0, anchor - lead);
  if (start > 0) {
    const space = text.indexOf(" ", start);
    start = space >= 0 && space < anchor ? space + 1 : start;
  }
  let end = Math.min(text.length, start + length);
  if (end < text.length) {
    const space = text.lastIndexOf(" ", end);
    if (space > anchor) end = space;
  }
  const head = start > 0 ? "…" : "";
  const tail = end < text.length ? "…" : "";
  const ranges = all
    .filter((r) => r.start >= start && r.end <= end)
    .map((r) => ({ start: r.start - start + head.length, end: r.end - start + head.length }));
  return { text: `${head}${text.slice(start, end)}${tail}`, ranges };
}
