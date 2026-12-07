import { PARAGRAPH } from "@/components/markdown/paragraph";
import type { CourseItem } from "./refs";

/** A course picture drawn as its chip, as `MdImage` draws any library
 *  picture it cannot show, alone in a reply paragraph. */
export function CourseChip({ item }: { item: CourseItem }) {
  return <p className={PARAGRAPH}>{item.chip}</p>;
}
