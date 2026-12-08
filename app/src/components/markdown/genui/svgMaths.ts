import { scanMaths } from "@/lib/markdown/mathScan";

const SVG_NS = "http://www.w3.org/2000/svg";

type FontSize = { value: number; unit: "" | "px" | "pt" | "rem" };

const FONT_SIZE_RE = /^(\d+(?:\.\d+)?|\.\d+)(px|pt|rem)?$/i;
const SUB_SCALE = 0.72;
const SVG_FONT_BOUNDS: Record<FontSize["unit"], [number, number]> = {
  "": [0.5, 48],
  px: [4, 48],
  pt: [3, 36],
  rem: [0.5, 2.5],
};

const SYMBOLS: Record<string, string> = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ϵ",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  vartheta: "ϑ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  pi: "π",
  varpi: "ϖ",
  rho: "ρ",
  varrho: "ϱ",
  sigma: "σ",
  varsigma: "ς",
  tau: "τ",
  upsilon: "υ",
  phi: "ϕ",
  varphi: "φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  Gamma: "Γ",
  Delta: "Δ",
  Theta: "Θ",
  Lambda: "Λ",
  Xi: "Ξ",
  Pi: "Π",
  Sigma: "Σ",
  Upsilon: "Υ",
  Phi: "Φ",
  Psi: "Ψ",
  Omega: "Ω",
  langle: "⟨",
  rangle: "⟩",
  lvert: "|",
  rvert: "|",
  vert: "|",
  mid: "∣",
  lVert: "‖",
  rVert: "‖",
  Vert: "‖",
  lfloor: "⌊",
  rfloor: "⌋",
  lceil: "⌈",
  rceil: "⌉",
  pm: "±",
  mp: "∓",
  times: "×",
  cdot: "·",
  ast: "∗",
  star: "⋆",
  div: "÷",
  circ: "∘",
  bullet: "•",
  oplus: "⊕",
  otimes: "⊗",
  odot: "⊙",
  le: "≤",
  leq: "≤",
  ge: "≥",
  geq: "≥",
  ne: "≠",
  neq: "≠",
  approx: "≈",
  equiv: "≡",
  sim: "∼",
  simeq: "≃",
  cong: "≅",
  propto: "∝",
  ll: "≪",
  gg: "≫",
  perp: "⊥",
  parallel: "∥",
  in: "∈",
  notin: "∉",
  ni: "∋",
  subset: "⊂",
  subseteq: "⊆",
  supset: "⊃",
  supseteq: "⊇",
  cup: "∪",
  cap: "∩",
  setminus: "∖",
  emptyset: "∅",
  varnothing: "∅",
  forall: "∀",
  exists: "∃",
  neg: "¬",
  lnot: "¬",
  land: "∧",
  wedge: "∧",
  lor: "∨",
  vee: "∨",
  to: "→",
  rightarrow: "→",
  leftarrow: "←",
  gets: "←",
  leftrightarrow: "↔",
  Rightarrow: "⇒",
  implies: "⇒",
  Leftarrow: "⇐",
  Leftrightarrow: "⇔",
  iff: "⇔",
  mapsto: "↦",
  uparrow: "↑",
  downarrow: "↓",
  nearrow: "↗",
  searrow: "↘",
  infty: "∞",
  partial: "∂",
  nabla: "∇",
  hbar: "ℏ",
  ell: "ℓ",
  Re: "ℜ",
  Im: "ℑ",
  aleph: "ℵ",
  degree: "°",
  angle: "∠",
  triangle: "△",
  dagger: "†",
  prime: "′",
  dots: "…",
  ldots: "…",
  cdots: "⋯",
  vdots: "⋮",
  ddots: "⋱",
  quad: "  ",
  qquad: "    ",
};

const OPEN_DELIMS = new Set(["langle", "lvert", "lVert", "lfloor", "lceil"]);

const OPERATORS = new Set([
  "sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh",
  "log", "ln", "exp", "det", "dim", "ker", "deg", "gcd", "arg", "min", "max", "sup", "inf", "mod", "Pr", "Tr",
]);

const BIG_OPS: Record<string, string> = {
  sum: "∑",
  prod: "∏",
  int: "∫",
  oint: "∮",
};

const ACCENTS: Record<string, string> = {
  hat: "\u0302",
  bar: "\u0304",
  tilde: "\u0303",
  vec: "\u20D7",
  dot: "\u0307",
  ddot: "\u0308",
};

const BLACKBOARD: Record<string, string> = {
  N: "ℕ",
  Z: "ℤ",
  Q: "ℚ",
  R: "ℝ",
  C: "ℂ",
  F: "𝔽",
  E: "𝔼",
  P: "ℙ",
};

const ESCAPED_CHARS: Record<string, string> = {
  "{": "{",
  "}": "}",
  "|": "‖",
  "$": "$",
  "%": "%",
  "_": "_",
  "#": "#",
  "&": "&",
  ",": "\u2009",
  ";": "\u2005",
  ":": "\u2005",
  " ": " ",
  "!": "",
};

const DELIMITERS: Record<string, string> = {
  "(": "(",
  ")": ")",
  "[": "[",
  "]": "]",
  "|": "|",
  "/": "/",
  ".": "",
};

type AstNode =
  | { kind: "text"; value: string }
  | { kind: "script"; shift: "sub" | "super"; children: AstNode[] }
  | { kind: "bold"; children: AstNode[] };

const hasOwn = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);
const isWs = (ch: string) => ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
const isLetter = (ch: string) => (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z");

/**
 * Replaces a text node inside an SVG `<text>` or `<tspan>` when it contains
 * `$…$` maths, converting supported TeX into SVG text and `<tspan>` sub/super
 * children built strictly via DOM APIs. Unsupported TeX falls back to the raw
 * TeX source without `$` delimiters; unclosed `$` stays literal text.
 */
export function svgMathify(node: Text): void {
  const parent = node.parentElement;
  if (!parent) return;
  while (node.nextSibling?.nodeType === Node.TEXT_NODE) {
    node.data += (node.nextSibling as Text).data;
    node.nextSibling.remove();
  }
  const value = node.data;
  if (!value.includes("$")) return;
  const { pieces } = scanMaths(value);
  if (pieces.length === 1 && "text" in pieces[0]) {
    if (pieces[0].text !== value) node.data = pieces[0].text;
    return;
  }
  const doc = node.ownerDocument;
  const baseSize = resolveFontSize(parent);
  const out: Node[] = [];
  for (const piece of pieces) {
    if ("text" in piece) {
      appendText(out, doc, piece.text);
    } else {
      const ast = parseTex(piece.tex);
      if (ast) renderAst(out, doc, ast, baseSize);
      else appendText(out, doc, piece.tex);
    }
  }
  node.replaceWith(...out);
}

function parseTex(source: string): AstNode[] | null {
  let pos = 0;

  const skipWs = () => {
    while (pos < source.length && isWs(source[pos])) pos++;
  };

  const readGroupRaw = (): string | null => {
    skipWs();
    if (source[pos] !== "{") return null;
    pos++;
    let depth = 1;
    const start = pos;
    while (pos < source.length && depth > 0) {
      const ch = source[pos];
      if (ch === "\\") {
        pos += 2;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      pos++;
    }
    if (depth !== 0) return null;
    return source.slice(start, pos - 1);
  };

  const parseDelimiter = (): string | null => {
    skipWs();
    if (pos >= source.length) return null;
    const ch = source[pos];
    if (hasOwn(DELIMITERS, ch)) {
      pos++;
      return DELIMITERS[ch];
    }
    if (ch !== "\\") return null;
    pos++;
    if (pos >= source.length) return null;
    if (!isLetter(source[pos])) {
      const sym = source[pos++];
      return sym === "{" || sym === "}" || sym === "|" ? ESCAPED_CHARS[sym] : null;
    }
    const start = pos;
    while (pos < source.length && isLetter(source[pos])) pos++;
    const cmd = source.slice(start, pos);
    return hasOwn(SYMBOLS, cmd) ? SYMBOLS[cmd] : null;
  };

  const parseAtom = (): AstNode[] | null => {
    skipWs();
    if (pos >= source.length) return null;
    const ch = source[pos];
    if (ch === "{") {
      pos++;
      const inner = parseSeq(true);
      if (!inner || source[pos] !== "}") return null;
      pos++;
      return inner;
    }
    if (ch === "}" || ch === "_" || ch === "^" || ch === "&") return null;
    if (ch === "\\") return parseCommand();
    pos++;
    return [{ kind: "text", value: mapChar(ch) }];
  };

  const parseCommand = (): AstNode[] | null => {
    pos++; // skip '\'
    if (pos >= source.length) return null;
    const ch = source[pos];
    if (!isLetter(ch)) {
      pos++;
      if (!hasOwn(ESCAPED_CHARS, ch)) return null;
      const mapped = ESCAPED_CHARS[ch];
      return mapped ? [{ kind: "text", value: mapped }] : [];
    }
    const start = pos;
    while (pos < source.length && isLetter(source[pos])) pos++;
    const cmd = source.slice(start, pos);

    if (cmd === "left" || cmd === "right") {
      const delim = parseDelimiter();
      if (delim === null) return null;
      return delim ? [{ kind: "text", value: delim }] : [];
    }

    if (cmd === "text") {
      const raw = readGroupRaw();
      if (raw === null) return null;
      const text = unescapeTextGroup(raw);
      return text === null ? null : [{ kind: "text", value: text }];
    }

    if (cmd === "mathrm" || cmd === "mathit" || cmd === "operatorname") {
      const arg = parseAtom();
      return arg;
    }

    if (cmd === "mathbf" || cmd === "boldsymbol" || cmd === "bm") {
      const arg = parseAtom();
      return arg ? [{ kind: "bold", children: arg }] : null;
    }

    if (cmd === "mathbb") {
      const arg = parseAtom();
      const plain = arg ? singlePlainText(arg) : null;
      if (!plain || !hasOwn(BLACKBOARD, plain)) return null;
      return [{ kind: "text", value: BLACKBOARD[plain] }];
    }

    if (hasOwn(ACCENTS, cmd)) {
      const arg = parseAtom();
      const plain = arg ? singlePlainText(arg) : null;
      if (!plain || Array.from(plain).length !== 1) return null;
      return [{ kind: "text", value: plain + ACCENTS[cmd] }];
    }

    if (cmd === "sqrt") {
      skipWs();
      if (source[pos] === "[") return null;
      const arg = parseAtom();
      const plain = arg ? singlePlainText(arg) : null;
      if (!plain || !/^[a-zA-Z0-9\u0370-\u03FF]+$/.test(plain)) return null;
      return [{ kind: "text", value: `√${plain}` }];
    }

    if (hasOwn(BIG_OPS, cmd)) {
      let look = pos;
      while (look < source.length && isWs(source[look])) look++;
      if (source[look] === "_" || source[look] === "^") return null;
      return [{ kind: "text", value: BIG_OPS[cmd] }];
    }

    if (OPERATORS.has(cmd)) {
      return [{ kind: "text", value: cmd }];
    }

    if (hasOwn(SYMBOLS, cmd)) {
      if (OPEN_DELIMS.has(cmd)) skipWs();
      return [{ kind: "text", value: SYMBOLS[cmd] }];
    }

    return null;
  };

  const parseSeq = (inGroup: boolean): AstNode[] | null => {
    const out: AstNode[] = [];
    let pendingSpace = false;
    let usedSub = false;
    let usedSup = false;

    while (pos < source.length) {
      const ch = source[pos];
      if (ch === "}") {
        if (!inGroup) return null;
        break;
      }
      if (ch === "&") return null;
      if (isWs(ch)) {
        skipWs();
        if (out.length > 0) pendingSpace = true;
        continue;
      }
      if (ch === "_" || ch === "^") {
        const isSup = ch === "^";
        if (isSup ? usedSup : usedSub) return null;
        pos++;
        const arg = parseAtom();
        if (!arg) return null;
        pendingSpace = false;
        if (isSup && isDegreeArg(arg)) {
          out.push({ kind: "text", value: "°" });
          usedSup = true;
          continue;
        }
        const trimmed = trimEdgeSpaces(arg);
        if (trimmed.length > 0) {
          out.push({ kind: "script", shift: isSup ? "super" : "sub", children: trimmed });
        }
        if (isSup) usedSup = true;
        else usedSub = true;
        continue;
      }

      if (pendingSpace) {
        out.push({ kind: "text", value: " " });
        pendingSpace = false;
      }
      usedSub = false;
      usedSup = false;

      if (ch === "{") {
        pos++;
        const inner = parseSeq(true);
        if (!inner || source[pos] !== "}") return null;
        pos++;
        out.push(...inner);
        continue;
      }

      if (ch === "\\") {
        const nodes = parseCommand();
        if (!nodes) return null;
        out.push(...nodes);
        continue;
      }

      pos++;
      out.push({ kind: "text", value: mapChar(ch) });
    }

    return out;
  };

  const result = parseSeq(false);
  if (!result || pos !== source.length) return null;
  return trimEdgeSpaces(result);
}

function mapChar(ch: string): string {
  if (ch === "-") return "\u2212";
  if (ch === "'") return "\u2032";
  return ch;
}

function unescapeTextGroup(raw: string): string | null {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "\\") {
      if (i + 1 >= raw.length) return null;
      const next = raw[++i];
      if (hasOwn(ESCAPED_CHARS, next)) out += ESCAPED_CHARS[next];
      else return null;
    } else if (ch === "{" || ch === "}") {
      return null;
    } else {
      out += ch;
    }
  }
  return out;
}

function singlePlainText(nodes: AstNode[]): string | null {
  let out = "";
  for (const n of nodes) {
    if (n.kind !== "text") return null;
    out += n.value;
  }
  return out.trim();
}

function isDegreeArg(nodes: AstNode[]): boolean {
  return singlePlainText(nodes) === "∘";
}

function trimEdgeSpaces(nodes: AstNode[]): AstNode[] {
  const out = nodes.slice();
  while (out.length > 0) {
    const first = out[0];
    if (first.kind === "text" && !first.value.trim()) out.shift();
    else break;
  }
  while (out.length > 0) {
    const last = out[out.length - 1];
    if (last.kind === "text" && !last.value.trim()) out.pop();
    else break;
  }
  return out;
}

function renderAst(out: Node[], doc: Document, nodes: AstNode[], baseSize: FontSize): void {
  for (const node of nodes) {
    if (node.kind === "text") {
      appendText(out, doc, node.value);
    } else if (node.kind === "script") {
      const nextSize = shrinkFontSize(baseSize);
      const tspan = doc.createElementNS(SVG_NS, "tspan");
      tspan.setAttribute("baseline-shift", node.shift);
      tspan.setAttribute("font-size", `${nextSize.value}${nextSize.unit}`);
      const kids: Node[] = [];
      renderAst(kids, doc, node.children, nextSize);
      for (const kid of kids) tspan.appendChild(kid);
      out.push(tspan);
    } else if (node.kind === "bold") {
      const tspan = doc.createElementNS(SVG_NS, "tspan");
      tspan.setAttribute("font-weight", "700");
      const kids: Node[] = [];
      renderAst(kids, doc, node.children, baseSize);
      for (const kid of kids) tspan.appendChild(kid);
      out.push(tspan);
    }
  }
}

function appendText(out: Node[], doc: Document, text: string): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.nodeType === Node.TEXT_NODE) {
    (last as Text).data += text;
  } else {
    out.push(doc.createTextNode(text));
  }
}

function parseFontSize(raw: string | null): FontSize | null {
  if (!raw) return null;
  const m = FONT_SIZE_RE.exec(raw.trim());
  if (!m) return null;
  const value = Number(m[1]);
  const unit = (m[2] ?? "").toLowerCase() as FontSize["unit"];
  if (!Number.isFinite(value) || value <= 0 || !hasOwn(SVG_FONT_BOUNDS, unit)) return null;
  return { value, unit };
}

function styleFontSize(style: string | null): FontSize | null {
  if (!style) return null;
  for (const decl of style.split(";")) {
    const at = decl.indexOf(":");
    if (at < 0) continue;
    if (decl.slice(0, at).trim().toLowerCase() === "font-size") {
      const parsed = parseFontSize(decl.slice(at + 1));
      if (parsed) return parsed;
    }
  }
  return null;
}

function resolveFontSize(el: Element): FontSize {
  let cur: Element | null = el;
  let hasSt = false;
  while (cur && cur.namespaceURI === SVG_NS) {
    const explicit = parseFontSize(cur.getAttribute("font-size")) ?? styleFontSize(cur.getAttribute("style"));
    if (explicit) return explicit;
    if (cur.classList?.contains("st")) hasSt = true;
    cur = cur.parentElement;
  }
  return { value: hasSt ? 11.5 : 13, unit: "px" };
}

function shrinkFontSize(base: FontSize): FontSize {
  const [min, max] = SVG_FONT_BOUNDS[base.unit];
  const scaled = Math.round(base.value * SUB_SCALE * 100) / 100;
  return { value: Math.min(max, Math.max(min, scaled)), unit: base.unit };
}
