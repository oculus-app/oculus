import { useEffect, useState } from "react";
import { fmtClockSecs, mediaSrc } from "@/lib/lectures/media";
import { createJobQueue, PictureCache, stampKey, type FileStamp } from "./pictureCache";

const read = createJobQueue(2);
/** Seconds per file; null for a length the file doesn't give. */
const lengths = new PictureCache<number | null>(500);

/** A sound's length from its metadata alone, over the media server (WebKit
 *  plays no media over the asset protocol); the element is let go after. */
function loadLength(file: FileStamp, live: () => boolean): Promise<number | null> {
  return lengths.load(stampKey(file), (anyLive) => read(async () => {
    const src = await mediaSrc(file.path);
    return new Promise<number | null>((resolve, reject) => {
      const audio = new Audio();
      const done = () => {
        audio.onloadedmetadata = null;
        audio.onerror = null;
        audio.removeAttribute("src");
        audio.load();
      };
      audio.preload = "metadata";
      audio.onloadedmetadata = () => {
        const seconds = audio.duration;
        done();
        resolve(Number.isFinite(seconds) && seconds > 0 ? seconds : null);
      };
      audio.onerror = () => {
        done();
        reject(new Error("no metadata"));
      };
      audio.src = src;
    });
  }, anyLive), live);
}

/** A sound card's length, bottom right where a video card has its play
 *  badge, counted as the player's clock counts it; nothing until it is
 *  known, or if the file can't say. */
export function AudioLength({ file }: { file: FileStamp }) {
  const key = stampKey(file);
  const [seconds, setSeconds] = useState<number | null>(() => lengths.peek(key) ?? null);
  useEffect(() => {
    let live = true;
    loadLength(file, () => live).then(
      (next) => live && setSeconds(next),
      () => {},
    );
    return () => {
      live = false;
    };
    // `key` names the file; the stamp object is rebuilt every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (seconds == null) return null;
  return (
    <span className="absolute bottom-2 right-2 rounded-[5px] bg-black/70 px-1.5 py-px text-[11px] leading-[1.45] font-medium text-white tabular-nums">
      {fmtClockSecs(seconds)}
    </span>
  );
}
