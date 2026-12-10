import { invoke } from "@tauri-apps/api/core";
import { getSetting, setSetting } from "@/lib/db/settings";

// What Oculus calls the student: the name they set in Settings →
// Instructions, else the first word of their Canvas display name, fetched
// once and kept so Home never waits on Canvas.

const NAME_KEY = "profile.name";
const CANVAS_NAME_KEY = "profile.canvasName";

/** Fired on `window` when the name is saved. */
export const PROFILE_UPDATED_EVENT = "oculus:profile-updated";

/** The longest name Settings accepts. */
export const NAME_MAX = 40;

/** The name the student set; empty when they haven't. */
export async function getSavedName(): Promise<string> {
  return (await getSetting(NAME_KEY))?.trim() ?? "";
}

export async function saveName(name: string): Promise<void> {
  await setSetting(NAME_KEY, name.trim().slice(0, NAME_MAX));
  window.dispatchEvent(new Event(PROFILE_UPDATED_EVENT));
}

/** First word of a display name. */
export function firstName(full: string): string {
  return full.trim().split(/\s+/)[0] ?? "";
}

let canvasAsked: Promise<string | null> | null = null;

/** The first word of the student's Canvas display name, or null when
 *  Canvas can't say. Asked once a run; a name it gives is kept. */
export async function canvasName(): Promise<string | null> {
  const kept = (await getSetting(CANVAS_NAME_KEY))?.trim();
  if (kept) return kept;
  canvasAsked ??= invoke<string>("canvas_short_name")
    .then(async (full) => {
      const name = firstName(full).slice(0, NAME_MAX);
      if (name) await setSetting(CANVAS_NAME_KEY, name);
      return name || null;
    })
    .catch(() => null);
  return canvasAsked;
}

/** What Oculus calls the student, or null when there is no name to use. */
export async function loadName(): Promise<string | null> {
  return (await getSavedName()) || (await canvasName());
}
