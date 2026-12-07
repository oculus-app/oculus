/** Fired after any write here so open boards re-read — a window event,
 *  since these writes start in the frontend. */
export const PROJECTS_UPDATED_EVENT = "oculus:projects-updated";

let held = 0;
let pending = false;

export function notifyProjectsUpdated(): void {
  if (held > 0) {
    pending = true;
    return;
  }
  window.dispatchEvent(new CustomEvent(PROJECTS_UPDATED_EVENT));
}

/** Runs several writes with their announcements held, then fires the event
 *  once if any fired, so a bulk edit makes listeners re-read once, not per task. */
export async function batchProjectsUpdates<T>(run: () => Promise<T>): Promise<T> {
  held++;
  try {
    return await run();
  } finally {
    held--;
    if (held === 0 && pending) {
      pending = false;
      notifyProjectsUpdated();
    }
  }
}
