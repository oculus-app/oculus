import { useEffect, useState } from "react";
import { Pause, Play } from "@phosphor-icons/react";
import { useTabActive } from "@/components/tabs/TabContext";
import { ControlButton, useMediaPlayer } from "@/components/media/MediaPlayer";
import { SpeedControl } from "@/components/media/SpeedControl";
import { SeekBar } from "@/components/media/player/SeekBar";
import { NO_STARTS } from "@/components/media/player/constants";
import { useLibraryPlayback } from "@/components/media/player/useLibraryPlayback";
import { fileKindOf } from "@/lib/files/kinds";
import { fmtClockSecs, mediaSrc } from "@/lib/lectures/media";
import { usePlayerPrefs } from "@/stores/lectures/playerPrefsStore";

const NO_CUES: never[] = [];
const noop = () => {};

/**
 * A sound file by its data-dir path: the kind's glyph and the name where a
 * video has its frame, then the lecture player's parts on the pane's own
 * ground — the scrub bar, play, the elapsed and total time, and the shared
 * speed (one `playbackRate` write per change, `useMediaElement`). Space and
 * ← → work as in the lecture player (`useMediaPlayer`); there is nothing to
 * caption, dock or take fullscreen. Served by the media server, as WebKit
 * plays no media over the asset protocol, and one sound at a time with the
 * lectures and library videos (`useLibraryPlayback`).
 */
export function AudioFileViewer({ path, name }: { path: string; name: string }) {
  const onScreen = useTabActive();
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setSrc(null);
    mediaSrc(path).then((url) => live && setSrc(url));
    return () => {
      live = false;
    };
  }, [path]);

  const player = useMediaPlayer({
    cues: NO_CUES,
    resetKey: path,
    dockTab: "transcript",
    hasCaptions: false,
    onToggleDock: noop,
    fullscreen: false,
  });
  const [el, setEl] = useState<HTMLAudioElement | null>(null);
  const { attach } = player;
  useEffect(() => attach(el), [el, attach]);
  useLibraryPlayback(el, onScreen);

  const speed = usePlayerPrefs((s) => s.speed);
  const setPrefs = usePlayerPrefs((s) => s.set);
  const { currentTime, duration, isPlaying } = player;
  const Glyph = fileKindOf(name).icon;

  return (
    <div ref={player.containerRef} className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 px-8 pb-12">
      {src && <audio ref={setEl} src={src} preload="metadata" />}
      <div className="flex min-w-0 max-w-full flex-col items-center gap-3">
        <Glyph size={44} weight="light" className="text-muted-foreground" aria-hidden />
        <p className="max-w-full truncate text-[13px] font-semibold text-foreground" title={name}>
          {name}
        </p>
      </div>
      <div className="w-full max-w-[420px]">
        <SeekBar
          value={Math.min(currentTime, duration)}
          max={duration || 1}
          previewSrc={null}
          chapters={NO_STARTS}
          endAt={null}
          surface="pane"
          onSeek={player.scrub}
        />
        <div className="mt-1 flex h-9 items-center gap-1">
          <ControlButton label={isPlaying ? "Pause" : "Play"} onClick={player.togglePlay} disabled={!el} surface="pane">
            {isPlaying ? <Pause size={16} weight="fill" /> : <Play size={16} weight="fill" />}
          </ControlButton>
          <span className="ml-1 select-none whitespace-nowrap text-[11.5px] tabular-nums text-foreground">
            {fmtClockSecs(Math.floor(currentTime), duration >= 3600)} <span className="text-muted-foreground">/</span>{" "}
            {fmtClockSecs(duration)}
          </span>
          <div className="flex-1" />
          <SpeedControl speed={speed} onChange={(s) => setPrefs({ speed: s })} surface="pane" />
        </div>
        {player.error && (
          <p role="alert" className="mt-2 text-center text-[12px] text-destructive">
            {player.error}
          </p>
        )}
      </div>
    </div>
  );
}
