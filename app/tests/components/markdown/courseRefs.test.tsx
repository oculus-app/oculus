import { describe, expect, test } from "bun:test";
import { courseRefsOf, groupCourseItems, showsClip } from "@/components/markdown/course/refs";

const REC = "courses/COMP10002/Course/Recordings";
const L14 = `${REC}/2024-08-21-lecture-14-quicksort`;
const L15 = `${REC}/2024-08-23-lecture-15-quicksort-analysis`;
const PDF = "courses/COMP10002/Course/Files/lec05.pdf";

const img = (src: string, alt = "") => <img src={src} alt={alt} />;

describe("courseRefsOf", () => {
  test("a paragraph of only course pictures, blank text between them, is a block", () => {
    const items = courseRefsOf([img(`${L14}#t=2601-2770`, "Traced"), "\n", img(`${PDF}#page=40`, "Loop"), " "])!;
    expect(items.map((i) => i.ref)).toEqual([
      { kind: "clip", folder: L14, from: 2601, to: 2770, caption: "Traced" },
      { kind: "slide", path: PDF, page: 40, caption: "Loop" },
    ]);
    expect(items[0].key).toBe(`${L14}#t=2601-2770`);
  });

  test("a single picture is a block too, read as the citation grammar reads it", () => {
    expect(courseRefsOf(img(`${L14}#t=1-2`))?.length).toBe(1);
    expect(courseRefsOf(img(`../../${L14}#t=1.5-2.25`))?.[0].ref).toEqual({ kind: "clip", folder: L14, from: 1.5, to: 2.25, caption: "" });
  });

  test("any word beside the pictures leaves the paragraph alone", () => {
    expect(courseRefsOf(["See ", img(`${L14}#t=2601-2770`)])).toBeNull();
    expect(courseRefsOf([img(`${L14}#t=2601-2770`), "\n", <strong key="b">and</strong>])).toBeNull();
  });

  test("a picture that is not course material leaves it alone", () => {
    expect(courseRefsOf([img(`${L14}#t=2601-2770`), "\n", img("https://example.com/a.png")])).toBeNull();
    expect(courseRefsOf(img("outputs/plot.png"))).toBeNull();
    expect(courseRefsOf(img(PDF))).toBeNull();
    expect(courseRefsOf(img("courses/COMP10002/Course/Files/notes.md#page=3"))).toBeNull();
    expect(courseRefsOf(img(`${L14}/source1.mp4#t=1-2`))).toBeNull();
  });

  test("a recording moment, or a range that is not a range, is not a clip", () => {
    expect(courseRefsOf(img(`${L14}#t=2601`))).toBeNull();
    expect(courseRefsOf(img(`${L14}#t=2770-2601`))).toBeNull();
    expect(courseRefsOf(img(`${L14}#t=2601-2601`))).toBeNull();
  });

  test("the same picture twice keeps distinct keys", () => {
    const items = courseRefsOf([img(`${L14}#t=1-2`), "\n", img(`${L14}#t=1-2`)])!;
    expect(items.map((i) => i.key)).toEqual([`${L14}#t=1-2`, `${L14}#t=1-2#1`]);
  });
});

describe("groupCourseItems", () => {
  test("slide, clip, clip, slide: a slide, a run of two clips, a slide", () => {
    const items = courseRefsOf([img(`${PDF}#page=1`), img(`${L14}#t=1-2`), img(`${L15}#t=3-4`), img(`${PDF}#page=2`)])!;
    expect(groupCourseItems(items).map((g) => (g.kind === "slide" ? "slide" : `clips:${g.items.length}`))).toEqual([
      "slide",
      "clips:2",
      "slide",
    ]);
  });

  test("clips either side of a slide are two runs", () => {
    const items = courseRefsOf([img(`${L14}#t=1-2`), img(`${PDF}#page=1`), img(`${L15}#t=3-4`)])!;
    expect(groupCourseItems(items).map((g) => g.kind)).toEqual(["clips", "slide", "clips"]);
  });
});

describe("showsClip", () => {
  test("a line that is one clip picture", () => {
    expect(showsClip(`Watch this:\n\n![Traced](${L14}#t=2601-2770)\n\nThen`)).toBe(true);
    expect(showsClip(`![](${L14}#t=1.5-9)`)).toBe(true);
  });

  test("not a moment, a chip in a sentence, or a slide", () => {
    expect(showsClip(`![Traced](${L14}#t=2601)`)).toBe(false);
    expect(showsClip(`See ![Traced](${L14}#t=2601-2770) here`)).toBe(false);
    expect(showsClip(`![Loop](${PDF}#page=40)`)).toBe(false);
  });
});
