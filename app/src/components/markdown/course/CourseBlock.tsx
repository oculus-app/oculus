/**
 * A reply paragraph of nothing but course pictures (`courseRefsOf`), laid
 * out by the app rather than the agent: each slide on its own, a single
 * clip as its figure, a run of consecutive clips together. Each case is its
 * own component in its own file, so changing how one case draws touches
 * nothing else: a slide is `SlideCase`, one clip `ClipCase` (with
 * `ClipNotDownloaded` for a lecture whose video is not on disk), a run
 * `ClipRun`. A picture past the reply's caps (`cap.ts`) is its chip
 * (`CourseChip`). Keys come from the pictures' targets, so a figure keeps its
 * state while the reply streams on below it.
 */
import { ClipCase } from "./ClipCase";
import { ClipRun } from "./ClipRun";
import { CourseChip } from "./CourseChip";
import { groupCourseItems, type CourseItem } from "./refs";
import { SlideCase } from "./SlideCase";

export { courseRefsOf } from "./refs";

export function CourseBlock({ items }: { items: CourseItem[] }) {
  return groupCourseItems(items).map((group) => {
    if (group.kind === "chip") return <CourseChip key={`chip:${group.item.key}`} item={group.item} />;
    if (group.kind === "slide") return <SlideCase key={`slide:${group.item.key}`} item={group.item} />;
    const [first] = group.items;
    if (group.items.length === 1) return <ClipCase key={`clip:${first.key}`} item={first} />;
    return <ClipRun key={`run:${first.key}`} items={group.items} />;
  });
}
