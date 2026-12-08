/**
 * Pushing a waiting file ahead of the others. `pushed` lists the paths the
 * student has explicitly prioritised, oldest press first, so a second press
 * goes behind the first and every file never pressed stays behind both, in the
 * order it arrived. A job that has left the queue (started or dropped) falls
 * out of `pushed` here.
 */
export function prioritiseJob<T extends { relativePath: string }>(
  queue: readonly T[],
  pushed: readonly string[],
  path: string,
): { queue: T[]; pushed: string[] } | null {
  if (!queue.some((job) => job.relativePath === path)) return null;
  const present = new Set(queue.map((job) => job.relativePath));
  const order = [...pushed.filter((p) => p !== path && present.has(p)), path];
  const byPath = new Map(queue.map((job) => [job.relativePath, job]));
  const front = order.map((p) => byPath.get(p) as T);
  const rest = queue.filter((job) => !order.includes(job.relativePath));
  return { queue: [...front, ...rest], pushed: order };
}

/**
 * Pick the next waiting job to run without mutating arrival order for viewed
 * files:
 * 1. Manual `pushed` jobs at the front of `queue` go first.
 * 2. Otherwise, if `viewed` is waiting in `queue`, take it next (clearing the
 *    viewed slot).
 * 3. Otherwise, take `queue[0]` in arrival order.
 */
export function takeNextJob<T extends { relativePath: string }>(
  queue: readonly T[],
  pushed: readonly string[],
  viewed: string | null,
): { job: T; queue: T[]; pushed: string[]; viewed: string | null } | null {
  if (queue.length === 0) return null;
  const present = new Set(queue.map((job) => job.relativePath));
  const livePushed = pushed.filter((p) => present.has(p));

  let pickIndex = 0;
  if (livePushed.length > 0) {
    const firstManual = queue.findIndex((job) => job.relativePath === livePushed[0]);
    if (firstManual >= 0) pickIndex = firstManual;
  } else if (viewed) {
    const viewedIndex = queue.findIndex((job) => job.relativePath === viewed);
    if (viewedIndex >= 0) pickIndex = viewedIndex;
  }

  const job = queue[pickIndex];
  const nextQueue = [...queue.slice(0, pickIndex), ...queue.slice(pickIndex + 1)];
  const nextPushed = livePushed.filter((p) => p !== job.relativePath);
  const nextViewed = viewed === job.relativePath ? null : viewed;
  return { job, queue: nextQueue, pushed: nextPushed, viewed: nextViewed };
}
