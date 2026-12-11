import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";

/** Each `pdf_render` held until the test lets it finish. */
const started: { page: number; finish: () => void }[] = [];
const previous = Object.getOwnPropertyDescriptor(globalThis, "ImageData");
let renderPage: typeof import("@/lib/pdf/pdfRender").renderPage;
let calls: { mockRestore(): void };

beforeAll(async () => {
  Object.assign(globalThis, {
    ImageData: class {
      constructor(
        public data: Uint8ClampedArray,
        public width: number,
        public height: number,
      ) {}
    },
  });
  // Spied, not stubbed on `window`: another test file replaces the module for the run.
  const core = await import("@tauri-apps/api/core");
  calls = spyOn(core, "invoke").mockImplementation(((_cmd: string, args: { page: number; width: number; height: number }) =>
    new Promise((resolve) =>
      started.push({ page: args.page, finish: () => resolve(new ArrayBuffer(args.width * args.height * 4)) }),
    )) as typeof core.invoke);
  // A queue of its own: other test files leave renders that never finish
  // holding the shared module's slots for the run.
  const own: string = "../../../src/lib/pdf/pdfRender.ts?queue";
  ({ renderPage } = await import(own));
});

afterAll(() => {
  calls.mockRestore();
  if (previous) Object.defineProperty(globalThis, "ImageData", previous);
  else Reflect.deleteProperty(globalThis, "ImageData");
});

const tick = () => new Promise((r) => setTimeout(r, 0));
const finish = async (page: number) => {
  const i = started.findIndex((s) => s.page === page);
  started.splice(i, 1)[0].finish();
  await tick();
};

test("a render behind the rest waits for every other one and takes one slot at most", async () => {
  const live = () => true;
  const behind = { behind: true };
  const seen: number[] = [];
  const log = (p: Promise<unknown>, page: number) => p.then(() => seen.push(page));
  // Five slides of a reply ask first: one starts, the rest wait.
  for (const page of [101, 102, 103, 104, 105]) log(renderPage("deck.pdf", page, 10, 10, live, behind), page);
  expect(started.map((s) => s.page)).toEqual([101]);
  // The viewer's pages take the other slot, and every slot that frees up,
  // though the slides asked first.
  for (const page of [1, 2, 3]) log(renderPage("deck.pdf", page, 10, 10, live), page);
  expect(started.map((s) => s.page)).toEqual([101, 1]);
  await finish(101);
  expect(started.map((s) => s.page)).toEqual([1, 3]);
  await finish(1);
  expect(started.map((s) => s.page)).toEqual([3, 2]);
  await finish(3);
  // Nothing of the viewer's waits: a slide again, newest first, one only.
  expect(started.map((s) => s.page)).toEqual([2, 105]);
  await finish(2);
  expect(started.map((s) => s.page)).toEqual([105]);
  for (const page of [105, 104, 103, 102]) await finish(page);
  expect(seen).toEqual([101, 1, 3, 2, 105, 104, 103, 102]);
});

test("a render whose figure left before its turn is dropped unrun", async () => {
  let here = true;
  const viewer = renderPage("deck.pdf", 7, 10, 10, () => true);
  const other = renderPage("deck.pdf", 8, 10, 10, () => true);
  const slide = renderPage("deck.pdf", 40, 10, 10, () => here, { behind: true });
  here = false;
  await finish(8);
  await finish(7);
  expect(await slide).toBeNull();
  expect(started).toEqual([]);
  await Promise.all([viewer, other]);
});
