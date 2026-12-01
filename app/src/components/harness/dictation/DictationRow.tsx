import { ArrowUpIcon, SpinnerGap, Stop, X } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { VoiceWaveform } from "./VoiceWaveform";
import type { Dictation } from "./useDictation";

/**
 * The compact composer's whole bar while it dictates, in place of the text
 * and the controls: Cancel at the left, the live trace where the text was,
 * then Stop and Send. Stop turns the recording into text in the box; Send
 * does the same and sends what lands (`onSend`, absent where a dictated
 * message cannot go straight out). From Stop until the text arrives the
 * trace is a spinner. As tall as the controls' 32px row.
 */
export function DictationRow({
  dictation: d,
  sendsAfter,
  onSend,
}: {
  dictation: Dictation;
  /** Send was pressed: the text goes out as it lands. */
  sendsAfter: boolean;
  onSend?: () => void;
}) {
  const recording = d.phase === "recording";
  const finishing = d.phase === "transcribing" || d.phase === "cleaning";
  const label = recording
    ? "Listening"
    : finishing
      ? sendsAfter
        ? "Finishing dictation, then sending"
        : "Finishing dictation"
      : "Preparing microphone";
  return (
    <div role="group" aria-label="Voice dictation" data-dictation={d.phase} className="flex min-h-8 min-w-0 flex-1 items-center gap-2">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Cancel dictation"
        className="shrink-0 text-muted-foreground hover:text-foreground"
        onClick={d.cancel}
      >
        <X />
      </Button>
      {recording ? (
        <VoiceWaveform analyser={d.analyser} className="h-8" />
      ) : finishing ? (
        <div className="flex min-w-0 flex-1 items-center gap-2 text-[13px] text-muted-foreground">
          <SpinnerGap className="shrink-0 motion-safe:animate-spin" size={15} aria-hidden />
          <span className="truncate">{label}</span>
        </div>
      ) : (
        // The microphone is opening: the trace's resting line.
        <div aria-hidden className="h-0 min-w-0 flex-1 border-t-2 border-dotted border-border" />
      )}
      <span className="sr-only" role="status">
        {label}
      </span>
      {recording && (
        <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums" aria-label="Recording duration">
          {Math.floor(d.elapsed / 60)}:{String(d.elapsed % 60).padStart(2, "0")}
        </span>
      )}
      {!finishing && (
        <Button
          type="button"
          variant="secondary"
          size="icon-sm"
          aria-label="Stop dictation"
          className="shrink-0"
          disabled={!recording}
          onClick={() => void d.finish()}
        >
          <Stop weight="fill" />
        </Button>
      )}
      <Button
        type="button"
        size="icon-sm"
        aria-label="Send dictation"
        className="shrink-0 will-change-[opacity]"
        disabled={!recording || !onSend}
        onClick={onSend}
      >
        <ArrowUpIcon weight="bold" className="size-3.5" />
      </Button>
    </div>
  );
}
