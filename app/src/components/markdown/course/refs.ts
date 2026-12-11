/**
 * What a reply's `![caption](target)` shows when it names course material
 * (docs/harness.md, "A reply can show a slide or a lecture clip"): a slide,
 * a course PDF with `#page=N`, or a clip, a recording folder with a
 * `#t=<from>-<to>` stretch in lecture seconds. Read through the citation
 * grammar (`lib/citations`), so a reference is spelled one way everywhere.
 */
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { fullCitation } from "@/lib/citations";
import { isCoursePath, recordingOf } from "@/lib/files/libraryLayout";

export interface SlideRef {
  kind: "slide";
  /** The PDF, data-dir-relative. */
  path: string;
  page: number;
  caption: string;
}

export interface ClipRef {
  kind: "clip";
  /** The recording folder, as `lectures.folder_rel` stores it. */
  folder: string;
  /** The stretch, in lecture seconds; `to` is past `from`. */
  from: number;
  to: number;
  caption: string;
}

export type CourseRef = SlideRef | ClipRef;

/** One picture of a block: what it names, the element the reply drew for it
 *  (the chip `MdImage` makes, drawn as it is wherever the block falls back),
 *  a key from its target that stays put while the reply streams on, and
 *  whether it is past the reply's caps (`cap.ts`), so it stays that chip. */
export interface CourseItem {
  ref: CourseRef;
  chip: ReactElement;
  key: string;
  over: boolean;
}

/** The prop `remarkCourseCap` gives a picture past the reply's caps. */
export const OVER_CAP = "data-course-chip";

export type SlideItem = CourseItem & { ref: SlideRef };
export type ClipItem = CourseItem & { ref: ClipRef };

/** What an image's `src` and `alt` name, or null for any other picture. */
export function courseRef(src: unknown, alt: unknown): CourseRef | null {
  if (typeof src !== "string") return null;
  const cite = fullCitation(src);
  if (!cite || !isCoursePath(cite.path)) return null;
  const caption = typeof alt === "string" ? alt.trim() : "";
  const path = cite.path.replace(/\/+$/, "");
  const folder = recordingOf(path);
  if (folder) {
    if (folder !== path || cite.at == null || cite.until == null) return null;
    return { kind: "clip", folder, from: cite.at, to: cite.until, caption };
  }
  if (cite.page && /\.pdf$/i.test(path)) return { kind: "slide", path, page: cite.page, caption };
  return null;
}

/**
 * A paragraph's children as the course pictures it holds, when it holds
 * nothing else (blank text between them, as consecutive image lines leave,
 * is fine); null for any other paragraph, so a picture inside a sentence, or
 * beside any other word, stays a chip.
 */
export function courseRefsOf(children: ReactNode): CourseItem[] | null {
  const list = Array.isArray(children) ? children : [children];
  const items: CourseItem[] = [];
  const seen = new Map<string, number>();
  for (const child of list) {
    if (child == null || child === false) continue;
    if (typeof child === "string" && !child.trim()) continue;
    if (!isValidElement(child)) return null;
    const props = child.props as { src?: unknown; alt?: unknown; node?: { tagName?: string } } & Record<string, unknown>;
    if (props.node && props.node.tagName !== "img") return null;
    const ref = courseRef(props.src, props.alt);
    if (!ref) return null;
    const target = String(props.src);
    const n = seen.get(target) ?? 0;
    seen.set(target, n + 1);
    items.push({ ref, chip: child, key: n ? `${target}#${n}` : target, over: props[OVER_CAP] != null });
  }
  return items.length ? items : null;
}

/** How a block lays its pictures out: each slide on its own, consecutive
 *  clips as one run, and a picture past the caps as its chip. */
export type CourseGroup =
  | { kind: "slide"; item: SlideItem }
  | { kind: "clips"; items: ClipItem[] }
  | { kind: "chip"; item: CourseItem };

export function groupCourseItems(items: CourseItem[]): CourseGroup[] {
  const groups: CourseGroup[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (item.over) groups.push({ kind: "chip", item });
    else if (isSlide(item)) groups.push({ kind: "slide", item });
    else if (last?.kind === "clips") last.items.push(item as ClipItem);
    else groups.push({ kind: "clips", items: [item as ClipItem] });
  }
  return groups;
}

const isSlide = (item: CourseItem): item is SlideItem => item.ref.kind === "slide";

/** A line that is one picture, `![alt](target)`, and nothing else. */
const PICTURE_LINE = /^[ \t]*!\[([^\]\n]*)\]\(([^)\s]+)\)[ \t]*$/gm;

/** Whether markdown holds a line that is one clip picture: the test, per
 *  streamed delta, for a reply that will show a clip. */
export function showsClip(text: string): boolean {
  if (!text.includes("![")) return false;
  for (const m of text.matchAll(PICTURE_LINE)) if (courseRef(m[2], m[1])?.kind === "clip") return true;
  return false;
}
