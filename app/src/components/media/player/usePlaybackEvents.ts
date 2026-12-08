import { useMemo, useRef, useState, type RefObject } from "react";
import { spanAt, type Cue } from "@/lib/lectures/media";
import { elementTime, inLead, shownTime } from "@/components/media/player/lead";

/** The clock: the playhead, the active cue and the file's own length, with the
 *  element-event handlers that keep them current. The clock, the cues and
 *  `seekTo` are in shown time, the element's less its hidden `lead` (`lead.ts`). */
export function usePlaybackEvents(
  cues: Cue[],
  videoRef: RefObject<HTMLMediaElement | null>,
  lead: number,
) {
  const cueStarts = useMemo(() => cues.map((cue) => cue.start), [cues]);
  const leadRef = useRef(lead);
  leadRef.current = lead;
  const [currentTime, setCurrentTime] = useState<number | null>(null);
  /** The element's time while it plays the lead, else null. */
  const [leadAt, setLeadAt] = useState<number | null>(null);
  // Derive this from the latest cues even if they arrive while paused.
  const activeCueIdx = currentTime !== null && leadAt === null ? spanAt(cueStarts, currentTime) : -1;
  /** The playhead for consumers that must not re-render with it: a prop would
   *  break a memoised dock on every `timeupdate`. */
  const atRef = useRef(0);
  /** `leadAt != null`, for the key handler. */
  const leadingRef = useRef(false);
  /** The file's own length — a catalogue duration can run short of the
   *  recording. `fallbackDuration` stands in until metadata arrives. */
  const [fileDuration, setFileDuration] = useState(0);

  /** Where a paused seek is headed until it lands, in element time: the clock
   *  shows this, not the keyframe a `fastSeek` stops at on the way. */
  const targetRef = useRef<number | null>(null);
  /** The element with a seek in flight; another element starts afresh. */
  const busyRef = useRef<HTMLMediaElement | null>(null);
  const queuedRef = useRef(false);

  /** One seek at a time, newest target wins: a keyframe `fastSeek` first, then
   *  the exact time. Paused, the app's video kept its old picture under exact
   *  seeks while the scrub preview, which seeks this way, repainted. */
  const issue = (v: HTMLMediaElement, exact: boolean) => {
    const t = targetRef.current;
    if (t === null) return;
    busyRef.current = v;
    queuedRef.current = false;
    v.addEventListener("seeked", () => landed(v, exact), { once: true });
    if (!exact && typeof v.fastSeek === "function") v.fastSeek(t);
    else v.currentTime = t;
  };

  const landed = (v: HTMLMediaElement, exact: boolean) => {
    if (busyRef.current !== v) return;
    const t = targetRef.current;
    if (queuedRef.current) return issue(v, false);
    if (!exact && t !== null && Math.abs(v.currentTime - t) > 0.05) return issue(v, true);
    busyRef.current = null;
    targetRef.current = null;
    handleTimeUpdate();
  };

  /** Seek the element to shown time `shown`. Playing, it simply jumps;
   *  paused, see `issue`. */
  const seekTo = (shown: number) => {
    const v = videoRef.current;
    if (!v) return;
    const seconds = elementTime(shown, leadRef.current);
    if (!v.paused || v.readyState < 1) {
      targetRef.current = null;
      busyRef.current = null;
      v.currentTime = seconds;
      return;
    }
    targetRef.current = seconds;
    queuedRef.current = true;
    if (busyRef.current !== v) issue(v, false);
  };

  const handleTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    const at = targetRef.current ?? v.currentTime;
    const t = shownTime(at, leadRef.current);
    setCurrentTime(t);
    atRef.current = t;
    // Before metadata the element reads 0 whatever it is about to resume at.
    const leading = (v.readyState >= 1 || targetRef.current != null) && inLead(at, leadRef.current);
    leadingRef.current = leading;
    setLeadAt(leading ? at : null);
  };

  /** The clock back at shown 0, out of the lead, for a player that shows
   *  another recording. The refs go with the state: a reader of them (the
   *  dock's moment chip, the arrow-key seeks) would otherwise see the last
   *  recording's time or lead until the first `timeupdate`. */
  const resetClock = () => {
    setCurrentTime(null);
    atRef.current = 0;
    setLeadAt(null);
    leadingRef.current = false;
  };

  // A stream still being sized reports Infinity or NaN; keep the fallback.
  const handleLoadedMetadata = () => {
    const v = videoRef.current;
    if (!v) return;
    if (Number.isFinite(v.duration) && v.duration > 0) setFileDuration(v.duration);
    handleTimeUpdate();
  };

  return {
    activeCueIdx,
    currentTime: currentTime ?? 0,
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
  };
}
