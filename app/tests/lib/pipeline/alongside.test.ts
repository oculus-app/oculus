import { beforeEach, describe, expect, test } from "bun:test";
import {
  afterScrape,
  LECTURE_LANES,
  startAlongside,
  stopAlongside,
  type SideWork,
} from "@/lib/pipeline/alongside";
import { LECTURES_CHANGED_EVENT } from "@/lib/lectures/download";
import { CALENDAR_UPDATED_EVENT } from "@/lib/planning/calendar/model";
import { useSyncStore } from "@/stores/sync/syncStore";

const SUBJECTS = [1, 2, 3, 4, 5].map((id) => ({ id, code: `S${id}` }));

/** A side whose lecture syncs wait until the test settles them. */
function fakeSide(options = { lectures: true, calendar: true }) {
  const log: string[] = [];
  const pending = new Map<number, { resolve: () => void; reject: (e: unknown) => void }>();
  let inFlight = 0;
  let peak = 0;
  const side: SideWork = {
    options: async () => options,
    lectures: (id) => {
      log.push(`lectures ${id}`);
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      return new Promise<void>((resolve, reject) => pending.set(id, { resolve, reject })).finally(() => {
        inFlight -= 1;
      });
    },
    calendar: async (id) => {
      log.push(`calendar ${id}`);
    },
    others: async () => {
      log.push("others");
      return ["Mac Calendar: denied"];
    },
    warn: (message) => log.push(`warn ${message}`),
    dispatch: (event) => log.push(event),
  };
  return {
    side,
    log,
    peak: () => peak,
    started: () => [...pending.keys()],
    /** Settle subject `id`'s lecture sync, then let the lanes move on. */
    settle: async (id: number, error?: string) => {
      const p = pending.get(id)!;
      if (error) p.reject(error);
      else p.resolve();
      await flush();
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let nextRun = 100;
/** A run the sync store tracks, as `triggerSync` leaves it. */
function begun(): number {
  const runId = nextRun++;
  useSyncStore.getState().begin(runId, SUBJECTS);
  return runId;
}

beforeEach(() => useSyncStore.getState().reset());

describe("lecture lists beside the scrape", () => {
  test("start with the run, two subjects at a time, each announced as it lands", async () => {
    const fake = fakeSide();
    const runId = begun();
    startAlongside(runId, SUBJECTS, { lectures: true, calendar: true }, fake.side);
    await flush();
    expect(fake.started()).toEqual([1, 2]);
    await fake.settle(2);
    expect(fake.started()).toEqual([1, 2, 3]);
    expect(fake.log.filter((l) => l === LECTURES_CHANGED_EVENT)).toHaveLength(1);
    for (const id of [1, 3, 4, 5]) {
      await flush();
      await fake.settle(id);
    }
    expect(fake.peak()).toBe(LECTURE_LANES);
    expect(fake.log.filter((l) => l === LECTURES_CHANGED_EVENT)).toHaveLength(5);
  });

  test("do not start when the Lectures option is off", async () => {
    const fake = fakeSide({ lectures: false, calendar: false });
    const runId = begun();
    startAlongside(runId, SUBJECTS, { lectures: false, calendar: false }, fake.side);
    await flush();
    await afterScrape(runId, SUBJECTS, false, fake.side);
    expect(fake.log).toEqual([]);
  });

  test("start once per run, and scrape-complete does not start them again", async () => {
    const fake = fakeSide();
    const runId = begun();
    startAlongside(runId, SUBJECTS, { lectures: true, calendar: true }, fake.side);
    startAlongside(runId, SUBJECTS, { lectures: true, calendar: true }, fake.side);
    await flush();
    expect(fake.started()).toEqual([1, 2]);
    const finished = afterScrape(runId, SUBJECTS, false, fake.side);
    for (const id of [1, 2, 3, 4, 5]) {
      await flush();
      await fake.settle(id);
    }
    await finished;
    expect(fake.log.filter((l) => l.startsWith("lectures "))).toHaveLength(5);
  });

  test("a failed subject warns and is not tried again at the end", async () => {
    const fake = fakeSide();
    const runId = begun();
    startAlongside(runId, SUBJECTS, { lectures: true, calendar: false }, fake.side);
    await flush();
    await fake.settle(1, "no session");
    const finished = afterScrape(runId, SUBJECTS, false, fake.side);
    for (const id of [2, 3, 4, 5]) {
      await flush();
      await fake.settle(id);
    }
    await finished;
    expect(fake.log).toContain("warn lectures S1: no session");
    expect(fake.log.filter((l) => l === "lectures 1")).toHaveLength(1);
  });

  test("a cancelled run starts no further subject", async () => {
    const fake = fakeSide();
    const runId = begun();
    startAlongside(runId, SUBJECTS, { lectures: true, calendar: true }, fake.side);
    await flush();
    stopAlongside(runId);
    await fake.settle(1);
    await fake.settle(2);
    await afterScrape(runId, SUBJECTS, true, fake.side);
    await flush();
    expect(fake.started()).toEqual([1, 2]);
    expect(fake.log).not.toContain("others");
  });

  test("a run that began without them has them started by scrape-complete", async () => {
    const fake = fakeSide();
    const runId = begun();
    // The scrape completed before the start was asked for.
    useSyncStore.getState().complete(5, false);
    startAlongside(runId, SUBJECTS, { lectures: true, calendar: true }, fake.side);
    await flush();
    expect(fake.started()).toEqual([]);
    const finished = afterScrape(runId, SUBJECTS, false, fake.side);
    await flush();
    expect(fake.started()).toEqual([1, 2]);
    for (const id of [1, 2, 3, 4, 5]) {
      await flush();
      await fake.settle(id);
    }
    await finished;
    expect(fake.log.filter((l) => l.startsWith("lectures "))).toHaveLength(5);
  });
});

describe("the run's end", () => {
  test("waits for every lecture list, then each calendar, the others and one update", async () => {
    const fake = fakeSide();
    const runId = begun();
    startAlongside(runId, SUBJECTS, { lectures: true, calendar: true }, fake.side);
    const finished = afterScrape(runId, SUBJECTS, false, fake.side);
    for (const id of [1, 2, 3, 4, 5]) {
      await flush();
      await fake.settle(id);
    }
    await finished;
    const end = fake.log.slice(fake.log.lastIndexOf(LECTURES_CHANGED_EVENT) + 1);
    expect(end).toEqual([
      "calendar 1",
      "calendar 2",
      "calendar 3",
      "calendar 4",
      "calendar 5",
      "others",
      "warn calendar Mac Calendar: denied",
      CALENDAR_UPDATED_EVENT,
    ]);
  });
});
