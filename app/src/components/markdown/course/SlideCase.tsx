import { CourseChip } from "./CourseChip";
import type { SlideItem } from "./refs";

/** A slide in a block: its chip. */
export function SlideCase({ item }: { item: SlideItem }) {
  return <CourseChip item={item} />;
}
