import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type Database from "@tauri-apps/plugin-sql";

// `getJobModels` over a stand-in for the `settings` table.
let stored: string | null = null;
let restore: () => void;
let jobs: typeof import("@/lib/db/jobModels");

beforeAll(async () => {
  const connection = await import("@/lib/db/connection");
  const db = spyOn(connection, "getDb").mockResolvedValue({
    execute: async () => ({ rowsAffected: 1, lastInsertId: 0 }),
    select: async () => (stored === null ? [] : [{ value: stored }]),
  } as unknown as Database);
  restore = () => db.mockRestore();
  jobs = await import("@/lib/db/jobModels");
});

afterAll(() => restore());

const getJobModels = () => jobs.getJobModels();

beforeEach(() => {
  stored = null;
});

describe("the Translation job", () => {
  test("is listed in Settings → Jobs with a default model", () => {
    expect(jobs.JOBS.map((j) => j.id)).toContain("translation");
    expect(jobs.JOBS.find((j) => j.id === "translation")?.label).toBe("Translation");
    const [first] = jobs.DEFAULT_JOB_MODELS.translation;
    expect(first.model).toBe("claude-haiku-4-5-20251001");
    expect(first.reasoningEffort).toBeNull();
  });

  test("a missing key is the default; a stored list is read as written", async () => {
    expect((await getJobModels()).translation).toEqual(jobs.DEFAULT_JOB_MODELS.translation);
    stored = JSON.stringify({ threadNaming: [] });
    expect((await getJobModels()).translation).toEqual(jobs.DEFAULT_JOB_MODELS.translation);
    stored = JSON.stringify({
      translation: [{ provider: "codex", model: "gpt-6-luna", reasoningEffort: "low" }],
    });
    expect((await getJobModels()).translation).toEqual([
      { provider: "codex", model: "gpt-6-luna", reasoningEffort: "low" },
    ]);
  });

  test("an emptied list is off, not the default; bad entries drop one by one", async () => {
    stored = JSON.stringify({ translation: [] });
    expect((await getJobModels()).translation).toEqual([]);
    stored = JSON.stringify({
      translation: [
        { provider: "nope", model: "x", reasoningEffort: null },
        { provider: "codex", model: "gpt-6-luna", reasoningEffort: null },
        { provider: "codex", model: "gpt-6-sol", reasoningEffort: null },
      ],
    });
    expect((await getJobModels()).translation.map((s) => s.model)).toEqual(["gpt-6-luna"]);
  });

  test("a legacy single object is a one-model list; unreadable value is the default", async () => {
    stored = JSON.stringify({
      translation: { provider: "codex", model: "gpt-6-luna", reasoningEffort: "low" },
    });
    expect((await getJobModels()).translation.map((s) => s.model)).toEqual(["gpt-6-luna"]);
    stored = "not json";
    expect((await getJobModels()).translation).toEqual(jobs.DEFAULT_JOB_MODELS.translation);
  });
});
