import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { SubjectRows } from "@/components/sync/progress/SubjectRows";
import { SyncLead, SyncLine } from "@/components/sync/progress/SyncLine";
import { flushSyncEvents, queueSyncEvent, useSyncStore } from "@/stores/sync/syncStore";
import { clientMarkup } from "../clientMarkup";

const client = clientMarkup();
beforeAll(client.install);
afterAll(client.restore);

const CODES = ["COMP30026_2026_SM2", "MAST20009_2026_SM2", "INFO20003_2026_SM2", "SWEN20003_2026_SM2"];

function midRun() {
  useSyncStore.getState().begin(7, CODES.map((code, id) => ({ id, code })));
  for (const [course, phase, done, total] of [
    [CODES[0], "ed", 120, 403],
    [CODES[1], "modules", 12, 40],
    [CODES[2], "files", 0, 0],
    [CODES[1], "complete", 0, 0],
  ] as const) queueSyncEvent({ kind: "progress", progress: { course, phase, done, total, label: "" } });
  queueSyncEvent({ kind: "subjects", done: 1, total: 4 });
  flushSyncEvents();
}

afterEach(() => {
  if (useSyncStore.getState().scraping) useSyncStore.getState().complete(0, false);
});

/** What a reader sees: the text and every label, not the data attributes. */
const visible = (html: string) =>
  [...html.matchAll(/>([^<]+)<|(?:aria-label|title)="([^"]*)"/g)].map((m) => m[1] ?? m[2]).join(" ");
const noRawCode = (html: string) => {
  for (const code of CODES) expect(visible(html)).not.toContain(code);
};

describe("sync progress names subjects by their short code", () => {
  test("the Sync page's rows: one per subject, in order, each with its state", async () => {
    midRun();
    const html = await client.render(<SubjectRows />);
    noRawCode(html);
    const rows = [...html.matchAll(/<div[^>]*data-subject-row[^>]*>/g)].map((m) => [
      /data-subject-row="([^"]+)"/.exec(m[0])?.[1],
      /data-status="([a-z]+)"/.exec(m[0])?.[1],
    ]);
    expect(rows).toEqual([
      [CODES[0], "running"],
      [CODES[1], "done"],
      [CODES[2], "running"],
      [CODES[3], "waiting"],
    ]);
    for (const short of ["COMP30026", "MAST20009", "INFO20003", "SWEN20003"]) expect(html).toContain(`>${short}<`);
    expect(html).toContain("120/403");
    expect(html).toContain(">Discussion<");
    expect(html).toContain(">Done<");
    expect(html).toContain(">Waiting<");
    // A phase with no count sweeps; one with a count fills.
    expect(html).toContain("progress-sweep");
    // Every row is the same fixed height.
    expect(html.match(/data-subject-row/g)?.length).toBe(4);
    expect(html.match(/h-8"/g)?.length).toBe(4);
  });

  test("the one-line form: the run's count and the subject running longest", async () => {
    midRun();
    const html = await client.render(<SyncLine />);
    noRawCode(html);
    expect(html).toContain(">1/4<");
    expect(html).toContain(">COMP30026<");
    expect(html).toContain(">Discussion<");
    expect(html).toContain(">120/403<");
    expect(html).not.toContain("MAST20009");
  });

  test("a lead from a tagged event is drawn the same way", async () => {
    const html = await client.render(<SyncLead lead={{ code: CODES[3], phase: "lectures", done: 0, total: 0 }} />);
    noRawCode(html);
    expect(html).toContain(">SWEN20003<");
    expect(html).toContain(">Lectures<");
  });
});
