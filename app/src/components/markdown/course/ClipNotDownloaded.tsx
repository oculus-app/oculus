import type { Lecture } from "@/lib/db";
import { CourseChip } from "./CourseChip";
import type { ClipItem } from "./refs";

/** A clip of a lecture with no video on disk: its chip. */
export function ClipNotDownloaded({ item }: { item: ClipItem; lecture: Lecture }) {
  return <CourseChip item={item} />;
}
