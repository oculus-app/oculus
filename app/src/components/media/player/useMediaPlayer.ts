import { useCallback, useEffect, useRef, useState } from "react";
import type { Cue } from "@/lib/lectures/media";
import { useActivePaneId } from "@/stores/shell/tabStore";
import { useTabId } from "@/components/tabs/TabContext";
import { useTranscriptDock, type DockSide } from "@/hooks/lectures/useTranscriptDock";
import { usePlayerPrefs, type DockTab } from "@/stores/lectures/playerPrefsStore";
import { useControlsVisibility } from "@/components/media/player/useControlsVisibility";
import { useFollow } from "@/components/media/player/useFollow";
import { useFullscreen } from "@/components/media/player/useFullscreen";
import { useKeyboardShortcuts } from "@/components/media/player/useKeyboardShortcuts";
import { useMediaElement } from "@/components/media/player/useMediaElement";
import { usePlaybackEvents } from "@/components/media/player/usePlaybackEvents";
import { leadProgress, shownDuration } from "@/components/media/player/lead";

export interface MediaPlayerOptions {
  cues: Cue[];
  /** Changes when the player shows another recording: the clock, play state,
   *  follow and the element's error start over. */
  resetKey: string;
  /** The recording's length until the file reports its own, in shown time. */
  fallbackDuration?: number;
  /** Seconds at the start of the file the clock does not count (a lecture's
   *  copyright intro, `lead.ts`). The clock, scrub bar, keys and `seek` are
   *  in shown time; the lead plays with the bar dimmed and no captions. */
  lead?: number;
  /** Shown seconds the clock and scrub bar stop at, for a player held to a
   *  stretch of the file (a reply's clip); the file's own length otherwise.
   *  Stopping playback there is the caller's. */
  span?: number;
  /** The dock tab whose minimum size applies (`useTranscriptDock`). */
  dockTab: DockTab;
  /** Width the video keeps beside a side dock, which draws at the bottom
   *  when the player is narrower (`useTranscriptDock`'s default if absent). */
  dockKeepWidth?: number;
  /** The dock's side, when the caller keeps it rather than the shared prefs. */
  dockSide?: DockSide;
  /** Side docks draw at the bottom while false; fullscreen keeps the saved side. */
  allowSideDock?: boolean;
  /** A passage is marked in the transcript: the dock keeps room for it. */
  dockMarked?: boolean;
  /** C has something to show. */
  hasCaptions: boolean;
  /** On screen while another pane plays this recording: Space calls
   *  `onClaim`, Escape still leaves fullscreen, every other key waits. */
  elsewhere?: boolean;
  /** Take playback over here, from `at` if given — Space, or a dock seek,
   *  while `elsewhere`. */
  onClaim?: (at?: number) => void;
  /** T. Without it, T shows or hides the dock. */
  onToggleDock?: () => void;
  /** F takes the player fullscreen; a sound has no frame to fill. */
  fullscreen?: boolean;
}

const NO_FULLSCREEN = () => {};

/** The player's state and actions; pass the result to `MediaPlayer`. */
export function useMediaPlayer({
  cues,
  resetKey,
  fallbackDuration = 0,
  lead = 0,
  span,
  dockTab,
  dockKeepWidth,
  dockSide,
  allowSideDock = true,
  dockMarked = false,
  hasCaptions,
  elsewhere = false,
  onClaim,
  onToggleDock,
  fullscreen = true,
}: MediaPlayerOptions) {
  /** The element while this player has it (`attach`). */
  const videoRef = useRef<HTMLMediaElement | null>(null);
  const {
    activeCueIdx,
    currentTime,
    setCurrentTime,
    leadAt,
    setLeadAt,
    leadingRef,
    atRef,
    resetClock,
    fileDuration,
    setFileDuration,
    handleTimeUpdate,
    handleLoadedMetadata,
    seekTo,
  } = usePlaybackEvents(cues, videoRef, lead);
  const seekToRef = useRef(seekTo);
  seekToRef.current = seekTo;
  const [isPlaying, setIsPlaying] = useState(false);
  /** The element's own failure; callers show theirs beside it. */
  const [error, setError] = useState<string | null>(null);
  const { following, setFollowing, followingRef, onScrollAway, onBackToLive } =
    useFollow();

  /** Only the focused pane's player answers keys. `tabId` is the pane. */
  const tabId = useTabId();
  const focused = useActivePaneId() === tabId;
  const captionsEnabled = usePlayerPrefs((s) => s.captionsEnabled);
  const dockOpen = usePlayerPrefs((s) => s.transcriptVisible);
  const setPrefs = usePlayerPrefs((s) => s.set);
  const closeDock = useCallback(() => setPrefs({ transcriptVisible: false }), [setPrefs]);

  const containerRef = useRef<HTMLDivElement>(null);
  const videoAreaRef = useRef<HTMLDivElement>(null);
  const togglePlayRef = useRef<() => void>(() => {});
  const toggleDockRef = useRef<() => void>(() => {});
  const toggleCaptionsRef = useRef<() => void>(() => {});
  const skipLeadRef = useRef<() => void>(() => {});
  const elsewhereRef = useRef(elsewhere);
  elsewhereRef.current = elsewhere;
  const claimRef = useRef(onClaim);
  claimRef.current = onClaim;

  const { isFullscreen, isFullscreenRef, toggleFullscreen } = useFullscreen();
  const dock = useTranscriptDock(
    containerRef, dockTab, dockKeepWidth, dockSide, allowSideDock || isFullscreen, dockMarked,
  );

  // Reset per recording; where playback resumes is the caller's call. This
  // effect is declared before the element's attach (`useMediaElement`, and a
  // lecture's `useSharedElement`), so an element already playing then sets the
  // clock from itself and wins over the zero.
  useEffect(() => {
    resetClock();
    setFileDuration(0);
    setIsPlaying(false);
    setError(null);
    setFollowing(true);
    followingRef.current = true;
  }, [resetKey]);

  /** What every clock in the player counts against. */
  const full = fileDuration ? shownDuration(fileDuration, lead) : fallbackDuration;
  const duration = span != null && span > 0 ? (full ? Math.min(full, span) : span) : full;
  /** The element is playing the lead; `leadProgress` is how far through. */
  const leading = leadAt != null;

  const { controlsVisible, revealControls, onPanelOpenChange, holds } =
    useControlsVisibility(isPlaying, videoRef);
  useKeyboardShortcuts({
    focused,
    toggleFullscreen: fullscreen ? toggleFullscreen : NO_FULLSCREEN,
    isFullscreenRef,
    videoRef,
    atRef,
    leadingRef,
    seekToRef,
    elsewhereRef,
    claimRef,
    togglePlayRef,
    toggleDockRef,
    toggleCaptionsRef,
    skipLeadRef,
  });

  const toggleDock = () => {
    if (onToggleDock) onToggleDock();
    else setPrefs({ transcriptVisible: !dockOpen });
  };
  toggleDockRef.current = toggleDock;

  // Captions come from the cues: no transcript, nothing to toggle.
  const toggleCaptions = () => {
    if (!hasCaptions) return;
    setPrefs({ captionsEnabled: !captionsEnabled });
  };
  toggleCaptionsRef.current = toggleCaptions;

  // A seek from the dock while the other pane has the video takes it over.
  const seek = useCallback((seconds: number) => {
    if (videoRef.current) seekToRef.current(seconds);
    else if (elsewhereRef.current) claimRef.current?.(seconds);
  }, []);

  /** The scrub bar's seek: the clock moves before the element reports it.
   *  Pressed during the lead, it ends it. */
  const scrub = (seconds: number) => {
    setCurrentTime(seconds);
    setLeadAt(null);
    seekTo(seconds);
  };

  /** Skip the lead and play from shown time 0. Playing first makes the seek
   *  a plain jump rather than a paused one, whose picture can sit on the
   *  lead's last frame. */
  const skipLead = () => {
    const v = videoRef.current;
    if (v?.paused) {
      v.play().catch(() => {});
      setIsPlaying(true);
    }
    scrub(0);
  };
  skipLeadRef.current = skipLead;

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play();
      setIsPlaying(true);
    } else {
      v.pause();
      setIsPlaying(false);
    }
  };
  togglePlayRef.current = togglePlay;

  const { leaderEl, attach } = useMediaElement({
    videoRef,
    handlers: {
      timeUpdate: handleTimeUpdate,
      loadedMetadata: handleLoadedMetadata,
      togglePlay,
      backToLive: onBackToLive,
    },
    setIsPlaying,
    setFileDuration,
    setError,
  });

  return {
    cues,
    /** The element while this player has it, for a caller's own listeners. */
    element: leaderEl,
    activeCueIdx,
    isPlaying,
    currentTime,
    atRef,
    duration,
    lead,
    leading,
    /** The element has reported its length, so `leading` is known. */
    ready: fileDuration > 0,
    leadProgress: leadAt != null ? leadProgress(leadAt, lead) : 0,
    isFullscreen,
    error,
    following,
    controlsVisible,
    elsewhere,
    hasCaptions,
    captionsEnabled,
    dockOpen,
    dock,
    containerRef,
    videoAreaRef,
    attach,
    togglePlay,
    seek,
    scrub,
    skipLead,
    toggleFullscreen,
    toggleDock,
    toggleCaptions,
    closeDock,
    onScrollAway,
    onBackToLive,
    revealControls,
    onPanelOpenChange,
    holds,
  };
}

export type MediaPlayerState = ReturnType<typeof useMediaPlayer>;
