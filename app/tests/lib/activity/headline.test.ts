import { describe, expect, test } from "bun:test";
import { headline, isUsualHour, partOfDay } from "@/lib/activity/headline";
import { dayKey, hoursByDay, type DayHours } from "@/lib/activity/usage";

// Thursday 10 December 2026.
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);

/** A day active for `minutes` in each of `hours`. */
function day(hours: number[], minutes = 40): DayHours {
  const out = new Array<number>(24).fill(0);
  for (const h of hours) out[h] = minutes * 60;
  return out;
}

/** `days` studied days ending the day before `now`, each at `hours`. */
function history(now: Date, days: number, hours: number[]): Map<string, DayHours> {
  const m = new Map<string, DayHours>();
  for (let i = 1; i <= days; i++) m.set(dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)), day(hours));
  return m;
}

const base = { name: "Andre", exam: null };

describe("headline", () => {
  test("a first visit is welcomed", () => {
    expect(headline({ ...base, now: at(10, 15), hours: new Map() })).toBe("Welcome to Oculus, Andre.");
  });

  test("the small hours are a late-night session", () => {
    const now = at(10, 1, 20);
    const line = headline({ ...base, now, hours: history(now, 3, [14]) });
    expect(line).toMatch(/late-night|midnight oil|Still up/);
    expect(line).toContain("Andre");
  });

  test("their usual hour is their sprint", () => {
    const now = at(10, 15, 5);
    expect(headline({ ...base, now, hours: history(now, 10, [15]) })).toMatch(
      /^(Right on time for your afternoon sprint, Andre\.|Ready for your afternoon sprint, Andre\?|Your usual afternoon session, Andre\. Let's go\.)$/,
    );
  });

  test("an hour off their habit is not called usual", () => {
    const now = at(10, 10, 5);
    expect(headline({ ...base, now, hours: history(now, 10, [20]) })).not.toMatch(/usual|sprint/);
  });

  test("a long session in progress outranks the habit", () => {
    const now = at(10, 15, 30);
    const hours = history(now, 10, [15]);
    hours.set(dayKey(now), day([14, 15], 30));
    expect(headline({ ...base, now, hours })).toMatch(/zone|Deep focus|Look at you go/);
  });

  test("days away is welcome back", () => {
    const now = at(10, 15);
    const hours = new Map([[dayKey(at(5, 12)), day([12])]]);
    expect(headline({ ...base, now, hours })).toMatch(/Welcome back|Good to see you again|5 days away/);
  });

  test("an exam in two days is crunch time", () => {
    const now = at(10, 10, 5);
    const line = headline({ ...base, now, hours: history(now, 2, [20]), exam: { code: "MAST30027", days: 2 } });
    expect(line).toMatch(/^(Crunch time, Andre\.|Final stretch before MAST30027, Andre\.)$/);
  });

  test("without a name the sentence still reads", () => {
    const now = at(10, 1);
    expect(headline({ now, name: null, exam: null, hours: history(now, 3, [14]) })).toMatch(
      /^(It's a late-night session\.|Burning the midnight oil\?|Still up\? Let's make it count\.)$/,
    );
  });

  test("holds still across the same hour's re-renders", () => {
    const hours = history(at(10, 0), 10, [20]);
    const a = headline({ ...base, now: at(10, 10, 1), hours });
    const b = headline({ ...base, now: at(10, 10, 59), hours });
    expect(a).toBe(b);
  });
});

describe("isUsualHour", () => {
  test("needs five studied days, three in ten of them near the hour", () => {
    expect(isUsualHour([day([15]), day([15]), day([15]), day([15])], 15)).toBe(false);
    expect(isUsualHour([day([15]), day([16]), day([9]), day([9]), day([9])], 15)).toBe(false);
    expect(isUsualHour([day([15]), day([16]), day([14]), day([9]), day([9])], 15)).toBe(true);
  });
});

describe("partOfDay", () => {
  test("splits the day", () => {
    expect([3, 6, 13, 18, 22].map((h) => partOfDay(at(10, h)))).toEqual([
      "night",
      "morning",
      "afternoon",
      "evening",
      "night",
    ]);
  });
});

describe("hoursByDay", () => {
  test("files each row under its day and hour", () => {
    const m = hoursByDay([
      { hour: "2026-12-10 09", active: 120 },
      { hour: "2026-12-10 23", active: 60 },
      { hour: "2026-12-09 00", active: 30 },
      { hour: "garbage", active: 999 },
    ]);
    expect(m.get("2026-12-10")?.[9]).toBe(120);
    expect(m.get("2026-12-10")?.[23]).toBe(60);
    expect(m.get("2026-12-09")?.[0]).toBe(30);
    expect(m.size).toBe(2);
  });
});
