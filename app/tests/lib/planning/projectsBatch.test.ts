import { afterAll, beforeAll, expect, test } from "bun:test";
import { batchProjectsUpdates, notifyProjectsUpdated, PROJECTS_UPDATED_EVENT } from "@/lib/planning/projects/events";

const target = new EventTarget();
let fired = 0;
const had = Object.getOwnPropertyDescriptor(globalThis, "window");

beforeAll(() => {
  Object.defineProperty(globalThis, "window", { value: target, configurable: true, writable: true });
  target.addEventListener(PROJECTS_UPDATED_EVENT, () => fired++);
});
afterAll(() => {
  if (had) Object.defineProperty(globalThis, "window", had);
  else Reflect.deleteProperty(globalThis, "window");
});

const write = async () => {
  await Promise.resolve();
  notifyProjectsUpdated();
};

test("N writes in a batch announce once, after the last", async () => {
  fired = 0;
  await batchProjectsUpdates(async () => {
    for (let i = 0; i < 5; i++) await write();
    expect(fired).toBe(0);
  });
  expect(fired).toBe(1);
});

test("outside a batch every write announces, and a batch that wrote nothing stays quiet", async () => {
  fired = 0;
  await write();
  await write();
  expect(fired).toBe(2);
  await batchProjectsUpdates(async () => {});
  expect(fired).toBe(2);
});

test("a failing batch still announces what it wrote, once, and rethrows", async () => {
  fired = 0;
  const run = batchProjectsUpdates(async () => {
    await write();
    await batchProjectsUpdates(async () => write());
    throw new Error("boom");
  });
  await expect(run).rejects.toThrow("boom");
  expect(fired).toBe(1);
});
