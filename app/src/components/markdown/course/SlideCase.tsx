import { CourseChip } from "./CourseChip";
import type { SlideItem } from "./refs";
import { SlideFigure } from "./SlideFigure";
import { useSlidePdf } from "./slidePages";

/**
 * A slide in a block: its figure, or its chip when the PDF can't be found or
 * opened, or has no such page. While the PDF is read the figure draws, with
 * a 16:9 box and its caption row, so a slide that is there keeps its place.
 */
export function SlideCase({ item }: { item: SlideItem }) {
  const pdf = useSlidePdf(item.ref.path);
  const chip = <CourseChip item={item} />;
  if (pdf === "missing") return chip;
  if (pdf && !pdf.pages[item.ref.page - 1]) return chip;
  return <SlideFigure slide={item.ref} pdf={pdf} fallback={chip} />;
}
