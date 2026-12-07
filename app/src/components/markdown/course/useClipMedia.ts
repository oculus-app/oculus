/**
 * What a clip figure draws from its lecture's files, each read once per
 * session and shared: the poster frame at the stretch's start
 * (`lecture_clip_poster`), the transcript's cues (in lecture time, as the
 * lecture player reads them, `useLectureTranscript`), the transcript of a
 * lecture whose row has none, fetched as the player's T key fetches it, and
 * the streaming URL of the file the player would play (`mediaSrc`).
 */
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Lecture } from "@/lib/db";
import { LECTURES_CHANGED_EVENT } from "@/lib/lectures/download";
import { lectureClipPoster } from "@/lib/lectures/frames";
import { mediaSrc, parseVtt, type Cue } from "@/lib/lectures/media";

/** A read in flight, or its value once it settled. */
interface Entry<T> {
  p: Promise<T>;
  done: boolean;
  v?: T;
}

const posters = new Map<string, Entry<string | null>>();
const transcripts = new Map<string, Entry<Cue[]>>();
const sources = new Map<string, Entry<string>>();
const fetched = new Map<string, Entry<string | null>>();

/** `key`'s value from `cache`, read with `load` the first time; undefined
 *  until it settles. A value already settled is there on the first render,
 *  so a figure drawn again (a row scrolled back) has its poster at once. */
function useCached<T>(
  key: string | null,
  cache: Map<string, Entry<T>>,
  load: () => Promise<T>,
  keep: (v: T) => boolean = () => true,
): T | undefined {
  const settled = key ? cache.get(key) : undefined;
  const [value, setValue] = useState<{ key: string; v: T } | null>(null);
  useEffect(() => {
    if (!key) return;
    let entry = cache.get(key);
    if (entry?.done) return;
    if (!entry) {
      const fresh: Entry<T> = { p: load(), done: false };
      fresh.p.then(
        (v) => (keep(v) ? Object.assign(fresh, { done: true, v }) : cache.delete(key)),
        // A failure is not kept: the next figure asks again.
        () => cache.delete(key),
      );
      cache.set(key, fresh);
      entry = fresh;
    }
    let stale = false;
    entry.p.then((v) => !stale && setValue({ key, v })).catch((e) => console.error("clip media failed", key, e));
    return () => {
      stale = true;
    };
    // `load` is the key's; a new closure for the same key reads the same thing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, cache]);
  if (settled?.done) return settled.v;
  return value && value.key === key ? value.v : undefined;
}

/** The poster at lecture second `from`, as an asset URL; null when the
 *  lecture has nothing downloaded to grab it from. */
export function useClipPoster(lectureId: string | null, from: number): string | null | undefined {
  const at = Math.max(0, Math.floor(from));
  const key = lectureId ? `${lectureId}@${at}` : null;
  // No poster (nothing downloaded yet) is asked again by the next figure.
  return useCached(key, posters, () => lectureClipPoster(lectureId!, at), (v) => v != null);
}

/** The cues of the transcript at `path`, or none when it can't be read. */
export function useTranscriptCues(path: string | null): Cue[] | undefined {
  return useCached(path, transcripts, () =>
    invoke<string>("echo360_read_transcript", { path: path! }).then(parseVtt, (e) => {
      console.error("transcript unreadable", path, e);
      return [] as Cue[];
    }),
  );
}

/**
 * Where `lecture`'s transcript is: its row's path, or for a row with none the
 * one `echo360_download_transcript` saves (in lecture time, recorded on the
 * row, which is then read again). Asked once per lecture for the session,
 * since a lecture with no captions published answers the same way each time.
 * Undefined while asked; null when it has none.
 */
export function useTranscriptPath(lecture: Lecture | null): string | null | undefined {
  const own = lecture?.transcript_path ?? null;
  const key = lecture && !own ? lecture.id : null;
  const got = useCached(key, fetched, () =>
    invoke<string>("echo360_download_transcript", {
      lessonId: lecture!.lesson_id,
      mediaId: lecture!.id,
      canvasCourseId: lecture!.subject_id,
    }).then(
      (path) => {
        window.dispatchEvent(new CustomEvent(LECTURES_CHANGED_EVENT));
        return path;
      },
      () => null,
    ),
  );
  return own ?? (key ? got : null);
}

/** The localhost URL `path` streams from; undefined while the media server
 *  is asked. */
export function useMediaUrl(path: string | null): string | undefined {
  return useCached(path, sources, () => mediaSrc(path!));
}
