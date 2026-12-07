import type { Lecture } from "@/lib/db";
import type { ClipItem } from "./refs";

/** A set's frame while it holds a clip whose lecture has no video on disk:
 *  the clip's chip, on the card's fill so it reads in either theme, in the
 *  middle of the black frame, which keeps its size. */
export function ClipSetMissing({ item }: { item: ClipItem; lecture: Lecture }) {
  return (
    <div data-clip-missing className="absolute inset-0 flex items-center justify-center px-6">
      <div className="max-w-full rounded-lg bg-card px-2.5 py-1">{item.chip}</div>
    </div>
  );
}
