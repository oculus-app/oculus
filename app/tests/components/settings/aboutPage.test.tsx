import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";

// Settings → About & Licenses on a stubbed `getAbout`: the texts once it
// answers, and an error with Try again when it fails.

// The page's own wrapper is stubbed, not `invoke`: a module mock lasts the
// whole run, and every other file's commands go through `invoke`.
let answer: () => Promise<unknown> = async () => null;
const calls: string[] = [];
mock.module("@/lib/about/about", () => ({
  getAbout: () => {
    calls.push("app_about");
    return answer();
  },
}));

const dom = parseHTML("<!doctype html><html><body></body></html>");
const globals = {
  window: dom.window,
  document: dom.document,
  navigator: { platform: "MacIntel", userAgent: "test" },
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  Text: dom.window.Text,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent ?? dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

let createRoot: typeof import("react-dom/client").createRoot;
let AboutPage: typeof import("@/pages/settings/AboutPage").default;

beforeAll(async () => {
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  ({ createRoot } = await import("react-dom/client"));
  ({ default: AboutPage } = await import("@/pages/settings/AboutPage"));
});

afterAll(() => {
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

beforeEach(() => {
  calls.length = 0;
});

async function mount() {
  const el = document.body.appendChild(document.createElement("div"));
  const root = createRoot(el);
  await act(async () => {
    root.render(<AboutPage />);
  });
  await act(async () => {
    for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { el, unmount: () => act(() => root.unmount()) };
}

test("the page shows the version, the data flows and both licence texts", async () => {
  answer = async () => ({ version: "1.2.3", license: "Apache License TEXT", notices: "THIRD-PARTY NOTICES TEXT" });
  const { el, unmount } = await mount();
  const text = el.textContent ?? "";
  expect(calls).toEqual(["app_about"]);
  expect(text).toContain("1.2.3");
  expect(text).toContain("MinerU cloud (in the PRC)");
  expect(text).toContain("Calendar links you subscribe to");
  const texts = [...el.querySelectorAll("pre")];
  expect(texts.map((pre) => pre.textContent)).toEqual(["Apache License TEXT", "THIRD-PARTY NOTICES TEXT"]);
  expect(texts.every((pre) => pre.hasAttribute("data-selectable") && pre.getAttribute("tabindex") === "0")).toBe(true);
  await unmount();
});

test("a failed read says why and offers Try again, which asks again", async () => {
  answer = async () => {
    throw "app_about is unavailable";
  };
  const { el, unmount } = await mount();
  expect(el.querySelector("[role=alert]")?.textContent).toContain("app_about is unavailable");
  expect(el.querySelectorAll("pre")).toHaveLength(0);

  answer = async () => ({ version: "1.2.3", license: "L", notices: "N" });
  const retry = [...el.querySelectorAll("button")].find((b) => b.textContent?.includes("Try again"));
  await act(async () => {
    retry!.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
    for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(calls).toEqual(["app_about", "app_about"]);
  expect(el.querySelector("[role=alert]")).toBeNull();
  expect(el.querySelectorAll("pre")).toHaveLength(2);
  await unmount();
});
