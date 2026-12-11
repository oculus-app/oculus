import { useEffect, useState } from "react";
import { MediaPlayer, useMediaPlayer } from "@/components/media/MediaPlayer";
import { useLibraryPlayback } from "@/components/media/player/useLibraryPlayback";
import { useTabActive } from "@/components/tabs/TabContext";
import { courseFileHasContent, readCourseFile } from "@/lib/files/courseFiles";
import { mediaSrc, parseVtt, type Cue } from "@/lib/lectures/media";

const noop = () => {};

/**
 * A downloaded video playing in its card: the app's media player filling the
 * frame, with the captions beside the file (`<video>.vtt`) when there are any
 * and no transcript dock. Mounted by Play, it starts at once; unmounting
 * pauses it, and it shares the app's one sound (`useLibraryPlayback`).
 */
export function LibraryInlinePlayer({ path }: { path: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let live = true;
    mediaSrc(path).then((url) => live && setSrc(url));
    return () => {
      live = false;
    };
  }, [path]);
  const cues = useSiblingCues(path);

  const player = useMediaPlayer({
    cues,
    resetKey: path,
    dockTab: "transcript",
    hasCaptions: cues.length > 0,
    onToggleDock: noop,
  });
  const [el, setEl] = useState<HTMLVideoElement | null>(null);
  const { attach } = player;
  useEffect(() => attach(el), [el, attach]);
  useLibraryPlayback(el, useTabActive());
  // A pause before playback starts rejects with AbortError, which is no fault.
  useEffect(() => {
    el?.play().catch((e) => e?.name !== "AbortError" && console.error("inline video play failed", e));
    return () => el?.pause();
  }, [el]);

  return (
    <MediaPlayer player={player} canPlay={!!src} previewSrc={src ?? null} captions={cues.length > 0}>
      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
        {src && <video ref={setEl} src={src} playsInline preload="auto" className="h-full w-full object-contain" />}
      </div>
    </MediaPlayer>
  );
}

/** The cues of the `.vtt` beside `path`; empty without one. */
function useSiblingCues(path: string): Cue[] {
  const [cues, setCues] = useState<Cue[]>([]);
  useEffect(() => {
    let live = true;
    const vtt = `${path}.vtt`;
    setCues([]);
    courseFileHasContent(vtt)
      .then(async (has) => (has ? parseVtt(await readCourseFile(vtt)) : []))
      .then((parsed) => live && setCues(parsed))
      .catch((e) => console.error(`captions of ${path} could not be read`, e));
    return () => {
      live = false;
    };
  }, [path]);
  return cues;
}
