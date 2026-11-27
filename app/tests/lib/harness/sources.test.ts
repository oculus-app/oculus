import { expect, test } from "bun:test";
import { sourceChoice, sourceKey, sourceLabel, sourceNote, toggleSource } from "@/lib/harness/sources";
import type { ChatSources, SourceRef } from "@/lib/harness/types";

const file: SourceRef = { fileId: 5, path: "courses/A/L05.pdf" };
const folder: SourceRef = { path: "courses/A/Course/Week 3/" };
const only = (items: SourceRef[]): ChatSources => ({ setting: "only", items });

test("a press adds a source last and a second takes it off, a file by its id", () => {
  const added = toggleSource([folder], file);
  expect(added).toEqual([folder, file]);
  // The same file, since moved.
  expect(toggleSource(added, { fileId: 5, path: "courses/A/L5.pdf" })).toEqual([folder]);
  expect(toggleSource(added, folder)).toEqual([file]);
});

test("only the id and path of a picked row are saved", () => {
  const row = { fileId: 5, path: file.path, filename: "L05.pdf" };
  expect(toggleSource([], row)).toStrictEqual([file]);
  expect(toggleSource([], { path: folder.path, fileId: undefined })).toStrictEqual([folder]);
  expect(sourceKey(file)).not.toBe(sourceKey({ path: file.path }));
});

test("a General chat says library where a subject chat says subject", () => {
  expect(sourceChoice("subject", "MAST10006")).toEqual({ label: "Whole subject", line: "Use everything in MAST10006" });
  expect(sourceChoice("subject", null).label).toBe("Whole library");
  expect(sourceChoice("focus", "MAST10006").line).toBe("Read these first, then the subject");
  expect(sourceChoice("focus", null).line).toBe("Read these first, then the library");
  expect(sourceChoice("only", null).line).toBe("Ask before going further");
  expect(sourceLabel({ setting: "subject", items: [file] }, true)).toBe("Whole library");
  expect(sourceLabel(only([file, folder]), false)).toBe("Only · 2");
  expect(sourceLabel({ setting: "focus", items: [] }, false)).toBe("Focus · 0");
});

test("the note never promises a lock, and says when nothing is sent", () => {
  expect(sourceNote({ setting: "subject", items: [file] }, 1, false)).toBeNull();
  expect(sourceNote(only([file]), 1, false)).toBe("The agent is told to use only these.");
  expect(sourceNote({ setting: "focus", items: [file] }, 1, false)).toBe("The agent is told to read these first.");
  expect(sourceNote(only([]), 0, false)).toBe("Nothing added yet, so the whole subject is used.");
  expect(sourceNote(only([file]), 0, true)).toBe("Nothing here can be used, so the whole library is used.");
});
