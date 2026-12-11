import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test, type Mock } from "bun:test";
import { parseHTML } from "linkedom";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import type { DbFile } from "@/lib/db";

// A video card's Play plays in the card, one inline player a pane; Open beside
// and ⌘-click keep the page the video opens on.

const dom = parseHTML("<!doctype html><html><body></body></html>");
const noopObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
const globals = {
  window: dom.window,
  document: dom.document,
  navigator: { platform: "MacIntel", userAgent: "test" },
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  Text: dom.window.Text,
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  ResizeObserver: noopObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

let createRoot: typeof import("react-dom/client").createRoot;
let WebVideoCard: typeof import("@/components/markdown/embed/WebVideoCard").WebVideoCard;
let TooltipProvider: typeof import("@/components/ui/tooltip").TooltipProvider;
let openLink: Mock<(url: string, newTab?: boolean) => Promise<void>>;
const restores: (() => void)[] = [];
const roots: Root[] = [];

beforeAll(async () => {
  Object.assign(globalThis, globals);
  const routers = await import("@/lib/shell/tabRouters");
  openLink = spyOn(routers, "openLink").mockResolvedValue();
  const store = await import("@/stores/lectures/webVideoStore");
  const info = spyOn(store, "webVideoInfo").mockResolvedValue({
    title: null,
    author_name: null,
    thumbnail_url: null,
    duration_s: null,
  });
  restores.push(() => openLink.mockRestore(), () => info.mockRestore());
  ({ createRoot } = await import("react-dom/client"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
  ({ WebVideoCard } = await import("@/components/markdown/embed/WebVideoCard"));
});

beforeEach(async () => {
  openLink.mockClear();
  await act(async () => roots.splice(0).forEach((r) => r.unmount()));
  document.body.innerHTML = "";
});

afterAll(async () => {
  await act(async () => roots.splice(0).forEach((r) => r.unmount()));
  for (const r of restores) r();
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

async function mount(node: ReactNode) {
  const host = document.body.appendChild(document.createElement("div"));
  await act(async () => {
    const root = createRoot(host);
    roots.push(root);
    root.render(<TooltipProvider>{node}</TooltipProvider>);
  });
  return host;
}

async function click(el: Element | null | undefined, metaKey = false) {
  expect(el).toBeTruthy();
  const e = new dom.window.Event("click", { bubbles: true });
  Object.assign(e, { metaKey });
  await act(async () => void el!.dispatchEvent(e));
}

const play = (host: Element) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Play"));
const beside = (host: Element) => host.querySelector('[aria-label="Open beside"]');
const frame = (host: Element) => host.querySelector("iframe")?.getAttribute("src") ?? null;

const vimeo = (id: string) => <WebVideoCard provider="vimeo" videoId={id} />;

describe("web video card", () => {
  test("Play plays a Vimeo video in the card, in Vimeo's player", async () => {
    const host = await mount(vimeo("123"));
    expect(frame(host)).toBeNull();
    await click(play(host));
    expect(frame(host)).toStartWith("https://player.vimeo.com/video/123?autoplay=1");
    expect(openLink).not.toHaveBeenCalled();
  });

  test("an unlisted Vimeo video's embed carries its hash", async () => {
    const host = await mount(<WebVideoCard provider="vimeo" videoId="123" hash="k9" />);
    await click(play(host));
    expect(frame(host)).toContain("h=k9");
  });

  test("one inline player a pane: starting another puts the first back to rest", async () => {
    const first = await mount(vimeo("1"));
    const second = await mount(vimeo("2"));
    await click(play(first));
    await click(play(second));
    expect(frame(first)).toBeNull();
    expect(play(first)).toBeTruthy();
    expect(frame(second)).not.toBeNull();
  });

  test("Open beside opens the video's page, at rest and while playing", async () => {
    const host = await mount(vimeo("9"));
    await click(beside(host));
    await click(play(host));
    await click(beside(host));
    const url = "https://vimeo.com/9";
    expect(openLink.mock.calls).toEqual([[url, false], [url, false]]);
  });

  test("⌘-click on Play opens a new tab and plays nothing", async () => {
    const host = await mount(vimeo("9"));
    await click(play(host), true);
    expect(openLink).toHaveBeenCalledWith("https://vimeo.com/9", true);
    expect(frame(host)).toBeNull();
  });

  test("a YouTube video's Play opens its page beside, with no second button", async () => {
    const host = await mount(<WebVideoCard provider="youtube" videoId="abc" />);
    expect(beside(host)).toBeNull();
    await click(play(host));
    expect(openLink).toHaveBeenCalledWith("https://www.youtube.com/watch?v=abc", false);
    expect(frame(host)).toBeNull();
  });
});
