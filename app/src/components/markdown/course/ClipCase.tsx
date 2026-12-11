import { ClipFigure } from "./ClipFigure";
import { ClipNotDownloaded } from "./ClipNotDownloaded";
import { CourseChip } from "./CourseChip";
import type { ClipItem } from "./refs";
import { clipVideoPath, useRecording } from "./useRecording";

/**
 * One clip, by what its lecture row says: no lecture has the folder → its
 * chip, for good; a lecture with no video on disk → `ClipNotDownloaded`;
 * otherwise the figure, which is also what draws while the row is unknown,
 * so a clip of a downloaded lecture never changes size when it arrives.
 */
export function ClipCase({ item }: { item: ClipItem }) {
  const lecture = useRecording(item.ref.folder);
  if (lecture === null) return <CourseChip item={item} />;
  if (lecture && !clipVideoPath(lecture, 1)) return <ClipNotDownloaded item={item} lecture={lecture} />;
  return <ClipFigure clip={item.ref} lecture={lecture} />;
}
