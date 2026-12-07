import { useCallback, useState } from "react";
import { useOneInlinePlayer } from "@/components/harness/video/useOneInlinePlayer";
import type { Lecture } from "@/lib/db";
import { cn } from "@/lib/utils";
import { usePlayerPrefs } from "@/stores/lectures/playerPrefsStore";
import { ClipSetList, LIST_BESIDE_ROWS, type SetRow } from "./ClipSetList";
import { ClipSetMissing } from "./ClipSetMissing";
import { ClipStage } from "./ClipStage";
import { CourseChip } from "./CourseChip";
import type { ClipItem } from "./refs";
import { clipVideoPath } from "./useRecording";

/**
 * Several clips sharing one frame (docs/harness.md, "A reply can show a
 * slide or a lecture clip"): `ClipStage` holding the picked clip, the first
 * until another is picked, and the list of them all. Picking a row at rest
 * swaps the poster, caption row and quote; picking while the player is out
 * swaps the stretch and plays it, re-seeking the same `<video>` for a clip
 * of the same recording. A clip that reaches its end stops there: the set
 * never moves on by itself.
 *
 * The list sits beside the frame when the block is 54rem wide (the 571px
 * frame, a gap and a list whose rows read), and holds no more rows than the
 * figure is tall, so it never needs a scroller of its own; otherwise it
 * sits below. `lectures` are `items`' rows; a clip no lecture has is left
 * out of the set and drawn as its chip under it.
 */
export function ClipSet({ items, lectures }: { items: ClipItem[]; lectures: (Lecture | null | undefined)[] }) {
  const rows: SetRow[] = [];
  const gone: ClipItem[] = [];
  items.forEach((item, i) => {
    const lecture = lectures[i];
    if (lecture === null) gone.push(item);
    else rows.push({ item, lecture });
  });

  const [picked, setPicked] = useState(rows[0].item.key);
  const current = rows.find((row) => row.item.key === picked) ?? rows[0];
  const [playing, setPlaying] = useState(false);
  const rest = useCallback(() => setPlaying(false), []);
  useOneInlinePlayer(playing, rest);

  const preferred = usePlayerPrefs((s) => s.mainSource);
  const onDisk = (row: SetRow) => !!row.lecture && !!clipVideoPath(row.lecture, preferred);
  const pick = (row: SetRow) => {
    setPicked(row.item.key);
    if (!onDisk(row)) setPlaying(false);
  };
  const missing =
    current.lecture && !onDisk(current) ? <ClipSetMissing item={current.item} lecture={current.lecture} /> : undefined;
  const beside = rows.length <= LIST_BESIDE_ROWS;

  return (
    <div data-clip-set className="@container/clipset my-3">
      <div
        className={cn(
          "flex flex-col gap-1.5",
          beside && "@[54rem]/clipset:flex-row @[54rem]/clipset:items-start @[54rem]/clipset:gap-5",
        )}
      >
        <ClipStage
          clip={current.item.ref}
          lecture={current.lecture}
          playing={playing && !missing}
          onPlay={() => setPlaying(true)}
          missing={missing}
          className="shrink-0"
        />
        <ClipSetList
          rows={rows}
          current={current.item.key}
          playing={playing && !missing}
          onPick={pick}
          className={cn(
            "w-full max-w-[571px]",
            beside && "@[54rem]/clipset:min-w-0 @[54rem]/clipset:max-w-none @[54rem]/clipset:flex-1",
          )}
        />
      </div>
      {gone.map((item) => (
        <CourseChip key={item.key} item={item} />
      ))}
    </div>
  );
}
