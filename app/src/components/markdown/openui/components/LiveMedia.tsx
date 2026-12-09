import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { defineComponent } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { getLecture, getChapters } from "@/lib/db";
import { lecturePagePath, LECTURE_CHAPTERS_EVENT } from "@/lib/lectures";
import { chaptersInLectureTime, introSecs } from "@/lib/lectures/timeline";
import { Frame } from "./Frame";
import { useLiveData } from "./useLiveData";

export function playbackLabel(seconds: number) {
  const at = Math.max(0, Math.floor(seconds));
  return `${Math.floor(at / 60)}:${String(at % 60).padStart(2, "0")}`;
}
export const Lecture = defineComponent({
  name: "Lecture",
  description:
    "A lecture's live title and chapter, with a link to play from at seconds. Read its id with the CLI.",
  props: z.object({ id: z.string(), at: z.number().nonnegative().nullish() }),
  component: function LectureView({ props }) {
    const data = useLiveData(
      `lecture:${props.id}`,
      async () => {
        const [lecture, chapters] = await Promise.all([
          getLecture(props.id),
          getChapters(props.id),
        ]);
        return { lecture, chapters };
      },
      [LECTURE_CHAPTERS_EVENT, "oculus:calendar-updated"],
    );
    const [thumb, setThumb] = useState<string | null>(null);
    useEffect(() => {
      let stale = false;
      setThumb(null);
      void invoke<string | null>("lecture_thumbnail", { lectureId: props.id })
        .then((path) => {
          if (!stale) setThumb(path ? convertFileSrc(path) : null);
        })
        .catch(() => {});
      return () => {
        stale = true;
      };
    }, [props.id]);
    const lecture = data.value?.lecture;
    // `at` is lecture time, as the transcript and the player count.
    const chapter =
      lecture &&
      chaptersInLectureTime(data.value?.chapters ?? [], introSecs(lecture))
        .filter((c) => c.start_seconds <= (props.at ?? 0))
        .slice(-1)[0];
    return (
      <Frame title={lecture?.title ?? "Lecture"}>
        {lecture ? (
          <Link
            to={lecturePagePath(lecture, props.at ?? undefined)}
            className="block space-y-2 hover:text-brand"
          >
            {thumb && (
              <img
                alt=""
                src={thumb}
                className="aspect-video w-full rounded-lg object-cover"
              />
            )}
            {chapter && (
              <p className="text-sm text-muted-foreground">{chapter.title}</p>
            )}
            <span className="text-sm">
              {props.at != null
                ? `Play from ${playbackLabel(props.at)}`
                : "Open lecture"}
            </span>
          </Link>
        ) : (
          <p className="text-sm text-muted-foreground">
            {data.error ??
              (data.value
                ? "This lecture is no longer available."
                : "Loading lecture…")}
          </p>
        )}
      </Frame>
    );
  },
});
