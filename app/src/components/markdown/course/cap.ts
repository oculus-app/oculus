/**
 * How much course material one reply shows: at most one slide and three
 * clips, in the order the reply names them; each picture past that stays its
 * chip (docs/harness.md, "Show me is the student's switch"). The agent is told
 * the same caps (`harness/app/show_me.rs`); this holds them whatever it
 * writes, and holds them the same whether Show me was on or off, so flipping
 * the switch never redraws a reply.
 */
import { courseRef } from "./refs";

export const SHOWN = { slide: 1, clip: 3 } as const;

type MdNode = {
  type: string;
  url?: string;
  alt?: string | null;
  value?: string;
  children?: MdNode[];
  data?: { hProperties?: Record<string, unknown> };
};

/** A paragraph's course pictures when it is nothing but them, as
 *  `courseRefsOf` decides at render; null for any other paragraph, whose
 *  pictures are chips and count for nothing. */
function pictures(p: MdNode): { node: MdNode; kind: "slide" | "clip" }[] | null {
  const out: { node: MdNode; kind: "slide" | "clip" }[] = [];
  for (const kid of p.children ?? []) {
    if (kid.type === "break" || (kid.type === "text" && !kid.value?.trim())) continue;
    if (kid.type !== "image") return null;
    const ref = courseRef(kid.url, kid.alt ?? "");
    if (!ref) return null;
    out.push({ node: kid, kind: ref.kind });
  }
  return out.length ? out : null;
}

function walk(node: MdNode, seen: { slide: number; clip: number }): void {
  if (node.type === "paragraph") {
    for (const { node: img, kind } of pictures(node) ?? []) {
      seen[kind] += 1;
      if (seen[kind] <= SHOWN[kind]) continue;
      img.data = { ...img.data, hProperties: { ...img.data?.hProperties, dataCourseChip: "true" } };
    }
    return;
  }
  for (const kid of node.children ?? []) walk(kid, seen);
}

/** remark plugin: marks each course picture past the caps, which reaches
 *  `courseRefsOf` as its `OVER_CAP` prop. */
export function remarkCourseCap() {
  return (tree: MdNode) => walk(tree, { slide: 0, clip: 0 });
}
