import { describe, expect, test } from "bun:test";
import { cuesInFileTime, introSecs, toFileTime } from "@/lib/lectures/timeline";
import { parseVtt } from "@/lib/lectures/media";

describe("lecture time to file time", () => {
  test("a null, negative or missing intro reads as 0", () => {
    expect(introSecs({ intro_secs: null })).toBe(0);
    expect(introSecs({ intro_secs: -2 })).toBe(0);
    expect(introSecs({ intro_secs: NaN })).toBe(0);
    expect(introSecs({ intro_secs: 14.08 })).toBe(14.08);
    expect(toFileTime(10, 4.07)).toBeCloseTo(14.07, 6);
  });

  test("cues move by the intro left in the file", () => {
    const cues = [{ start: 17.86, end: 20.57, text: "Testing, testing." }];
    expect(cuesInFileTime(cues, 14.08)[0].start).toBeCloseTo(31.94, 6);
    expect(cuesInFileTime(cues, 14.08)[0].end).toBeCloseTo(34.65, 6);
    expect(cuesInFileTime(cues, 4.07)[0].start).toBeCloseTo(21.93, 6);
    expect(cuesInFileTime(cues, 0)).toBe(cues);
  });

  test("the lecture-time marker is not a cue", () => {
    const vtt =
      "WEBVTT\n\nNOTE oculus: lecture time\n\n00:00:17.860 --> 00:00:20.570\n" +
      "<v Speaker 1>Testing, testing.\n\nNOTE CONF {\"raw\":[99,99]}\n";
    expect(parseVtt(vtt)).toEqual([{ start: 17.86, end: 20.57, text: "Testing, testing." }]);
  });
});
