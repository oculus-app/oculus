import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act, useRef } from "react";
import type { Root } from "react-dom/client";
import type { Cue } from "@/lib/lectures/media";

const dom = parseHTML("<!doctype html><html><body></body></html>");
const globals = {
  window: dom.window,
  document: dom.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

let createRoot: typeof import("react-dom/client").createRoot;
let usePlaybackEvents: typeof import("@/components/media/player/usePlaybackEvents").usePlaybackEvents;
let root: Root;
let host: HTMLDivElement;
let clock: ReturnType<typeof usePlaybackEvents>;
const cues: Cue[] = [
  { start: 0, end: 10, text: "a" },
  { start: 10, end: 20, text: "b" },
];

function Probe({
  video,
  lead = 0,
  transcript = cues,
}: {
  video: { currentTime: number; readyState?: number };
  lead?: number;
  transcript?: Cue[];
}) {
  const ref = useRef(video as unknown as HTMLVideoElement);
  clock = usePlaybackEvents(transcript, ref, lead);
  return <span>{clock.currentTime}</span>;
}

beforeAll(async () => {
  Object.assign(globalThis, globals);
  ({ createRoot } = await import("react-dom/client"));
  ({ usePlaybackEvents } = await import("@/components/media/player/usePlaybackEvents"));
});

test("captions loaded while paused use the current shown time", async () => {
  const video = { currentTime: 24, readyState: 4 };
  await act(async () => root.render(<Probe video={video} lead={12} transcript={[]} />));
  await act(async () => clock.handleTimeUpdate());
  expect(clock.currentTime).toBe(12);
  expect(clock.activeCueIdx).toBe(-1);

  await act(async () => root.render(<Probe video={video} lead={12} />));
  expect(clock.activeCueIdx).toBe(1);
});

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

afterAll(() => {
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

describe("the playback clock's reset", () => {
  test("another recording's reset puts the playhead ref back at 0 with the state", async () => {
    await act(async () => root.render(<Probe video={{ currentTime: 754 }} />));
    await act(async () => clock.handleTimeUpdate());
    expect(clock.currentTime).toBe(754);
    expect(clock.atRef.current).toBe(754);
    expect(clock.activeCueIdx).toBe(1);

    await act(async () => clock.resetClock());
    expect(clock.currentTime).toBe(0);
    expect(clock.activeCueIdx).toBe(-1);
    // The dock's moment chip and the arrow-key seeks read this, not the state.
    expect(clock.atRef.current).toBe(0);
  });

  test("a timeupdate after the reset sets the clock again, so an attach that follows wins", async () => {
    await act(async () => root.render(<Probe video={{ currentTime: 754 }} />));
    await act(async () => clock.resetClock());
    await act(async () => clock.handleTimeUpdate());
    expect(clock.atRef.current).toBe(754);
    expect(clock.currentTime).toBe(754);
  });

  test("a reset during the lead leaves the lead, at lecture time 0", async () => {
    await act(async () => root.render(<Probe video={{ currentTime: 6, readyState: 4 }} lead={14} />));
    await act(async () => clock.handleTimeUpdate());
    expect(clock.leadAt).toBe(6);
    expect(clock.leadingRef.current).toBe(true);
    expect(clock.currentTime).toBe(0);

    await act(async () => clock.resetClock());
    expect(clock.leadAt).toBeNull();
    // The arrow keys read this: → would otherwise skip a lead the new recording isn't in.
    expect(clock.leadingRef.current).toBe(false);
    expect(clock.currentTime).toBe(0);
    expect(clock.atRef.current).toBe(0);
  });
});
