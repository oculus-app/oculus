import { ClipCase } from "./ClipCase";
import type { ClipItem } from "./refs";

/** Two or more consecutive clips: each its own figure, one under another. */
export function ClipRun({ items }: { items: ClipItem[] }) {
  return items.map((item) => <ClipCase key={item.key} item={item} />);
}
