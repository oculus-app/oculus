import { useEffect, useMemo, useRef, useState } from "react";
import { MediaPlayer, useMediaPlayer } from "@/components/media/MediaPlayer";
import { useLibraryPlayback } from "@/components/media/player/useLibraryPlayback";
import { useTabActive } from "@/components/tabs/TabContext";
import { cuesBetween } from "@/lib/lectures/media";
import { toFileTime } from "@/lib/lectures/timeline";
import { useTranscriptCues } from "./useClipMedia";

const noop = () => {};

/** How close to the stretch's end counts as there, in seconds: a frame. */
const AT_END = 0.04;

/**
 * The app's media player filling a clip's frame, held to the stretch
 * `from`–`to` of the recording (lecture seconds). The element plays
 * file time, lecture time plus `intro` (`lib/lectures/timeline.ts`), so the
 * stretch's start is the player's hidden lead and its length the clock's
 * span: the clock and the scrub bar count the stretch alone. Mounted by
 * Play, it starts at once and pauses at the stretch's end; Play from there
 * starts the stretch again. Unmounting pauses it. No fullscreen: the
 * player's fixed overlay, inside a reply's row, paints under the chat's
 * column and composer.
 */
export function ClipPlayer({
  src,
  intro,
  from,
  to,
  transcriptPath,
  onReady,
}: {
  /** The streaming URL (`mediaSrc`); undefined while it resolves. */
  src: string | undefined;
  /** The lecture's `introSecs`. */
  intro: number;
  from: number;
  to: number;
  transcriptPath: string | null;
  /** The element has a frame of the stretch to show, or failed: the poster
   *  over it can go. */
  onReady: () => void;
}) {
  const lead = toFileTime(from, intro);
  const end = toFileTime(to, intro);
  const transcript = useTranscriptCues(transcriptPath);
  // Saved cues are in lecture time. The player's clock starts at the clip's
  // first second, so clip the cues to the stretch and count from there.
  const cues = useMemo(
    () =>
      cuesBetween(transcript ?? [], from, to).map((cue) => ({
        ...cue,
        start: Math.max(0, cue.start - from),
        end: Math.min(to, cue.end) - from,
      })),
    [transcript, from, to],
  );
  const player = useMediaPlayer({
    cues,
    resetKey: src ?? "",
    fallbackDuration: to - from,
    lead,
    span: to - from,
    dockTab: "transcript",
    hasCaptions: cues.length > 0,
    onToggleDock: noop,
    fullscreen: false,
  });
  const [el, setEl] = useState<HTMLVideoElement | null>(null);
  const { attach } = player;
  useEffect(() => attach(el), [el, attach]);
  useLibraryPlayback(el, useTabActive());

  const readyRef = useRef(onReady);
  readyRef.current = onReady;

  // Start at the stretch's start; the poster stays until a frame is there.
  useEffect(() => {
    if (!el) return;
    const ready = () => readyRef.current();
    const seeked = () => el.readyState >= 2 && ready();
    const start = () => {
      el.currentTime = lead;
      // A pause before playback starts rejects with AbortError, which is no fault.
      el.play().catch((e) => e?.name !== "AbortError" && console.error("clip play failed", e));
    };
    el.addEventListener("playing", ready, { once: true });
    el.addEventListener("seeked", seeked);
    el.addEventListener("error", ready, { once: true });
    if (el.readyState >= 1) start();
    else el.addEventListener("loadedmetadata", start, { once: true });
    return () => {
      el.removeEventListener("playing", ready);
      el.removeEventListener("seeked", seeked);
      el.removeEventListener("error", ready);
      el.removeEventListener("loadedmetadata", start);
    };
  }, [el, lead]);

  // Held to the stretch: a frame-accurate stop at its end while playing
  // (`timeupdate` alone comes four times a second), and Play at the end, or
  // from before the start, plays the stretch from its start.
  useEffect(() => {
    if (!el) return;
    let frame = 0;
    const check = () => {
      if (el.paused) return;
      if (el.currentTime >= end - AT_END) el.pause();
      else frame = requestAnimationFrame(check);
    };
    const onPlay = () => {
      if (el.currentTime >= end - AT_END * 6 || el.currentTime < lead - 0.5) el.currentTime = lead;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(check);
    };
    const onTimeUpdate = () => {
      if (!el.paused && el.currentTime >= end - AT_END) el.pause();
    };
    el.addEventListener("play", onPlay);
    el.addEventListener("timeupdate", onTimeUpdate);
    if (!el.paused) onPlay();
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("play", onPlay);
      el.removeEventListener("timeupdate", onTimeUpdate);
    };
  }, [el, lead, end]);

  useEffect(() => (el ? () => el.pause() : undefined), [el]);

  return (
    <div className="absolute inset-0 flex">
      <MediaPlayer player={player} canPlay={!!src} previewSrc={src ?? null} fullscreen={false}>
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          {src && (
            <video ref={setEl} src={src} playsInline preload="auto" className="h-full w-full object-contain" />
          )}
        </div>
      </MediaPlayer>
    </div>
  );
}
