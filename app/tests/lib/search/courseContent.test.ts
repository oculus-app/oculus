import { describe, expect, test } from "bun:test";
import type { LibraryFileHit, PageTextHit, Subject } from "@/lib/db";
import { searchCourseContent, type CourseContentSources } from "@/lib/search/courseContent";
import type { LectureTextHit } from "@/lib/search/lectureText";
import { clearSyncedText, readSyncedText } from "@/lib/search/syncedText";

const file = (id: number, relative_path: string, subject_id = 1, subject_code = "MAST10006"): LibraryFileHit =>
  ({ id, relative_path, subject_id, subject_code, filename: relative_path.split("/").pop(), scraped_at: "t", content_changed_at: null, modified_at: null, size_bytes: id }) as LibraryFileHit;

const ED = "courses/MAST10006/Course/Discussion";
const LESSONS = "courses/MAST10006/Course/Lessons";
const thread = (n: number, title: string, body: string, answered = true) => ({
  file: file(100 + n, `${ED}/${String(n).padStart(4, "0")}-${title.toLowerCase().replace(/\W+/g, "-")}.md`),
  markdown: `---\nnumber: ${n}\ntype: "question"\nanswered: ${answered}\ncategory: "Lectures"\n---\n# ${title}\n\n**#${n} · question · ${answered ? "resolved" : "unresolved"} · Lectures**  \n**By:** A · 2026-10-0${n % 9 + 1} 10:00\n\n---\n\n${body}\n\n## Replies\nThanks`,
});

const TEXT = new Map<string, string>([
  ...[
    thread(139, "Partial Fractions", "How do I split $\\frac { 1 } { x ( x + 1 ) }$ into partial fractions?"),
    thread(140, "Integration", "I do not get partial fractions in exercise 4.6", false),
    thread(141, "Limits", "Nothing about it"),
  ].map((t) => [t.file.relative_path, t.markdown] as const),
]);
const FILES = new Map<string, LibraryFileHit[]>([
  ["ed", [...TEXT.keys()].map((p, i) => file(139 + i, p))],
  ["lessons", [
    file(1, `${LESSONS}/5-calculus.md`),
    file(2, `${LESSONS}/5-calculus/01-methods.md`),
  ]],
]);
TEXT.set(`${LESSONS}/5-calculus.md`, `---\ned_lesson_id: 5\ntitle: "Calculus"\nmodule: "Week 5"\nslides:\n  - {"id":1,"title":"Methods"}\n---\n# Calculus`);
TEXT.set(`${LESSONS}/5-calculus/01-methods.md`, `---\ntitle: "Methods"\n---\n# Methods\n\nSplit it into partial fractions first.`);

const slideHit = (n: number): PageTextHit => ({
  file_id: n, subject_id: 1, subject_code: "MAST10006", relative_path: `courses/MAST10006/Course/Files/s${n}.pdf`,
  filename: `s${n}.pdf`, category: "file", page_no: 170 + n,
  text: "## Partial Fractions\n\nLet $f ( x )$ and $g ( x )$ be polynomials", snippet: "", 
} as PageTextHit);
const lectureHit = (n: number): LectureTextHit => ({
  id: `lec${n}`, date: "2026-09-0" + n, at: `2026-09-0${n}T09:00:00Z`, subject: "MAST10006", title: `Lecture ${n}`, from: 60 * n, to: 60 * n + 30,
  text: "now we use partial fractions here", reference: `courses/MAST10006/Course/Recordings/l${n}#t=${60 * n}-${60 * n + 30}`, score: 1,
});

const calls: string[] = [];
const sources = (over: Partial<CourseContentSources> = {}): Partial<CourseContentSources> => ({
  pageText: async (_q, limit = 5, scope) => { calls.push(`page:${limit}:${scope?.subjectId}`); return [slideHit(1), slideHit(2), slideHit(3)].slice(0, limit); },
  lectureText: async (_q, subjectId, limit = 8) => { calls.push(`lecture:${limit}:${subjectId}`); return [lectureHit(1), lectureHit(2)].slice(0, limit); },
  subjects: async () => [{ id: 1, code: "MAST10006" } as Subject],
  syncedFiles: async (category) => FILES.get(category) ?? [],
  readText: (files) => readSyncedText(files, async (p) => {
    const text = TEXT.get(p);
    if (text === undefined) throw new Error("gone");
    return text;
  }),
  ...over,
});

describe("searchCourseContent", () => {
  test("returns the four groups with what a row needs, snippets cleaned of maths", async () => {
    clearSyncedText();
    const r = await searchCourseContent("partial fractions", {}, sources());
    expect(r.slides.error).toBeNull();
    expect(r.slides.hits[0]).toMatchObject({ fileId: 1, filename: "s1.pdf", subject: "MAST10006", subjectId: 1, page: 171 });
    expect(r.slides.hits[0].snippet.text).toBe("Partial Fractions Let f(x) and g(x) be polynomials");
    expect(r.slides.hits[0].snippet.ranges).toEqual([{ start: 0, end: 7 }, { start: 8, end: 17 }]);

    expect(r.lectures.hits[0]).toMatchObject({ id: "lec1", subject: "MAST10006", subjectId: 1, title: "Lecture 1", date: "2026-09-01", from: 60, to: 90 });
    expect(r.lectures.hits[0].citation).toBe("courses/MAST10006/Course/Recordings/l1#t=60-90");

    // #139 says both words in its title, so it leads; #141 lacks them.
    expect(r.discussion.hits.map((h) => h.number)).toEqual([139, 140]);
    expect(r.discussion.hits[0]).toMatchObject({ title: "Partial Fractions", answered: true, category: "Lectures", subject: "MAST10006" });
    expect(r.discussion.hits[1].answered).toBe(false);
    expect(r.discussion.hits[0].snippet.text).toContain("1/(x(x + 1))");
    expect(r.discussion.unreadable).toBe(0);

    expect(r.lessons.hits).toHaveLength(1);
    expect(r.lessons.hits[0]).toMatchObject({ lessonId: 5, title: "Calculus", module: "Week 5", slide: { title: "Methods" } });
    expect(r.lessons.hits[0].snippet.ranges.length).toBe(2);
  });

  test("marks a lecture's stemmed form of a plural the student typed", async () => {
    const r = await searchCourseContent("fractions", {}, sources({
      lectureText: async () => [{ ...lectureHit(1), text: "so a partial fraction is a fraction" }],
    }));
    const { text, ranges } = r.lectures.hits[0].snippet;
    expect(ranges.map((x) => text.slice(x.start, x.end))).toEqual(["fraction", "fraction"]);
  });

  test("runs the four searches at once", async () => {
    clearSyncedText();
    const started: string[] = [];
    const release: (() => void)[] = [];
    const hold = (name: string) => { started.push(name); return new Promise<void>((res) => release.push(res)); };
    const done = searchCourseContent("partial", {}, sources({
      pageText: async () => { await hold("slides"); return []; },
      lectureText: async () => { await hold("lectures"); return []; },
      syncedFiles: async (c) => { await hold(c); return []; },
    }));
    await new Promise((r) => setTimeout(r, 5));
    expect(started.sort()).toEqual(["ed", "lectures", "lessons", "slides"]);
    release.forEach((r) => r());
    await done;
  });

  test("`only` searches just the groups named and leaves the others unread", async () => {
    clearSyncedText();
    calls.length = 0;
    const r = await searchCourseContent("partial fractions", { only: ["lectures"] }, sources({
      pageText: async () => { throw new Error("must not be read"); },
      syncedFiles: async () => { throw new Error("must not be read"); },
    }));
    expect(r.lectures.hits.length).toBe(2);
    expect(r.slides).toEqual({ hits: [], error: null });
    expect(r.discussion).toEqual({ hits: [], error: null, unreadable: 0 });
    expect(calls).toEqual(["lecture:8:undefined"]);
  });

  test("a lecture row carries its start time and no transcript count", async () => {
    clearSyncedText();
    const r = await searchCourseContent("partial fractions", { only: ["lectures"] }, sources());
    expect(r.lectures.hits[0].at).toBe("2026-09-01T09:00:00Z");
    expect("withoutTranscript" in r.lectures).toBe(false);
  });

  test("one failing group reports its error and leaves the others' hits", async () => {
    clearSyncedText();
    const r = await searchCourseContent("partial fractions", {}, sources({
      lectureText: async () => { throw "transcripts could not be read"; },
      pageText: async () => { throw new Error("no such table: pages_fts"); },
    }));
    expect(r.lectures).toEqual({ hits: [], error: "transcripts could not be read" });
    expect(r.slides).toEqual({ hits: [], error: "no such table: pages_fts" });
    expect(r.discussion.error).toBeNull();
    expect(r.discussion.hits.length).toBe(2);
    expect(r.lessons.hits.length).toBe(1);
  });

  test("a failing Ed listing or subject read fails only its group", async () => {
    clearSyncedText();
    const r = await searchCourseContent("partial", {}, sources({
      syncedFiles: async (c) => { if (c === "ed") throw new Error("db locked"); return FILES.get(c) ?? []; },
      subjects: async () => { throw new Error("subjects failed"); },
    }));
    expect(r.discussion).toEqual({ hits: [], error: "db locked", unreadable: 0 });
    expect(r.lectures.error).toBe("subjects failed");
    expect(r.slides.hits.length).toBe(3);
    expect(r.lessons.error).toBeNull();
  });

  test("counts Ed files that cannot be read instead of hiding them", async () => {
    clearSyncedText();
    const r = await searchCourseContent("partial", {}, sources({
      syncedFiles: async (c) => c === "ed" ? [...(FILES.get("ed") ?? []), file(999, `${ED}/9999-missing.md`)] : [],
    }));
    expect(r.discussion.unreadable).toBe(1);
    expect(r.discussion.hits.length).toBe(2);
  });

  test("passes the limit and the subject to every group and caps Ed rows", async () => {
    clearSyncedText();
    calls.length = 0;
    const r = await searchCourseContent("partial fractions", { subjectId: 1, limitPerGroup: 1 }, sources());
    expect(calls.sort()).toEqual(["lecture:1:1", "page:1:1"]);
    expect([r.slides.hits.length, r.lectures.hits.length, r.discussion.hits.length]).toEqual([1, 1, 1]);
  });

  test("a blank query searches nothing", async () => {
    calls.length = 0;
    const r = await searchCourseContent("   ", {}, sources());
    expect(calls).toEqual([]);
    expect(r.slides.hits.length + r.lectures.hits.length + r.discussion.hits.length + r.lessons.hits.length).toBe(0);
    expect(r.lectures.error).toBeNull();
  });
});

describe("readSyncedText", () => {
  test("reads an unchanged file once, rereads a changed one and retries a failed read", async () => {
    clearSyncedText();
    const reads: string[] = [];
    let fail = true;
    const read = async (p: string) => { reads.push(p); if (p === "bad" && fail) throw new Error("x"); return `text of ${p}`; };
    const a = file(1, "a"); const bad = file(2, "bad");
    expect((await readSyncedText([a, bad], read)).unreadable).toBe(1);
    expect((await readSyncedText([a], read)).read[0].markdown).toBe("text of a");
    expect(reads.filter((p) => p === "a")).toHaveLength(1);
    await readSyncedText([{ ...a, scraped_at: "later" }], read);
    expect(reads.filter((p) => p === "a")).toHaveLength(2);
    fail = false;
    expect((await readSyncedText([bad], read)).unreadable).toBe(0);
  });
});
