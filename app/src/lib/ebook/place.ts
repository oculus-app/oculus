/**
 * Where each e-book was left, on this device only: the chapter and how far
 * down it (0 at its top, 1 at its end), so a book reopens there. The most
 * recently read books are kept; older ones are forgotten. A damaged entry
 * reads as none.
 */

export const PLACE_KEY = "oculus-ebook-places-v1";
/** The books whose place is kept. */
export const PLACE_LIMIT = 40;

export interface ReadingPlace {
  chapter: string;
  fraction: number;
}

type Places = Record<string, ReadingPlace & { at: number }>;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function places(): Places {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PLACE_KEY) ?? "null");
    return isRecord(saved) ? (saved as Places) : {};
  } catch {
    return {};
  }
}

export function loadPlace(path: string): ReadingPlace | null {
  const saved: unknown = places()[path];
  if (!isRecord(saved) || typeof saved.chapter !== "string" || typeof saved.fraction !== "number") return null;
  if (!Number.isFinite(saved.fraction)) return null;
  return { chapter: saved.chapter, fraction: Math.min(1, Math.max(0, saved.fraction)) };
}

export function savePlace(path: string, { chapter, fraction }: ReadingPlace, now = Date.now()): void {
  const all = places();
  all[path] = { chapter, fraction: Math.min(1, Math.max(0, fraction)), at: now };
  const keys = Object.keys(all);
  if (keys.length > PLACE_LIMIT) {
    keys.sort((a, b) => (all[a]?.at ?? 0) - (all[b]?.at ?? 0));
    for (const old of keys.slice(0, keys.length - PLACE_LIMIT)) delete all[old];
  }
  try {
    localStorage.setItem(PLACE_KEY, JSON.stringify(all));
  } catch {
    /* storage unavailable: the book opens at its start next time */
  }
}
