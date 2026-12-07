import { ClipCase } from "./ClipCase";
import { ClipSet } from "./ClipSet";
import type { ClipItem } from "./refs";
import { useRecordings } from "./useRecordings";

/**
 * Two or more consecutive clips: one `ClipSet` of those whose recording a
 * lecture has, or not yet known. A recording no lecture has is its chip, so
 * with fewer than two clips left each clip is drawn on its own (`ClipCase`).
 */
export function ClipRun({ items }: { items: ClipItem[] }) {
  const lectures = useRecordings(items.map((item) => item.ref.folder));
  if (lectures.filter((lecture) => lecture !== null).length < 2)
    return items.map((item) => <ClipCase key={item.key} item={item} />);
  return <ClipSet items={items} lectures={lectures} />;
}
