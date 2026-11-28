import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act, useRef } from "react";
import type { Root } from "react-dom/client";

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
let useKeepFocus: typeof import("@/components/harness/composer/useKeepFocus").useKeepFocus;
let root: Root;
let host: HTMLDivElement;
let outside: HTMLButtonElement;
/** The id of each element `focus()` was called on, in order. */
let focused: string[];
let arm: () => void;
const focusOf = dom.window.HTMLElement.prototype.focus;

// The dock's shape: a wrapper, and inside it a text box replaced when its key changes.
function Dock({ draftKey }: { draftKey: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  arm = useKeepFocus(wrap, draftKey);
  return (
    <div ref={wrap}>
      <div key={draftKey} id={draftKey} role="textbox" contentEditable />
    </div>
  );
}

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, { getSelection: () => null });
  dom.window.HTMLElement.prototype.focus = function (this: HTMLElement) {
    focused.push(this.id);
  };
  ({ createRoot } = await import("react-dom/client"));
  ({ useKeepFocus } = await import("@/components/harness/composer/useKeepFocus"));
});

beforeEach(async () => {
  focused = [];
  host = document.body.appendChild(document.createElement("div"));
  outside = document.body.appendChild(document.createElement("button"));
  root = createRoot(host);
  await act(async () => root.render(<Dock draftKey="new:lecture:a" />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  outside.remove();
});

afterAll(() => {
  dom.window.HTMLElement.prototype.focus = focusOf;
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const rekey = (key: string) => act(async () => root.render(<Dock draftKey={key} />));

describe("useKeepFocus", () => {
  test("a send that armed it puts focus in the box that replaces the old one", async () => {
    arm();
    await rekey("thread:7");
    expect(focused).toEqual(["thread:7"]);
  });

  test("it is used once: a later re-key leaves focus alone", async () => {
    arm();
    await rekey("thread:7");
    await rekey("new:lecture:a");
    expect(focused).toEqual(["thread:7"]);
  });

  test("a re-key nobody armed does not take focus", async () => {
    await rekey("thread:7");
    expect(focused).toEqual([]);
  });

  test("a press outside the dock after the send keeps focus where the student put it", async () => {
    arm();
    await act(async () => {
      outside.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
    });
    await rekey("thread:7");
    expect(focused).toEqual([]);
  });

  test("a press inside the dock does not cancel it", async () => {
    arm();
    await act(async () => {
      host.querySelector("[role=textbox]")!.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
    });
    await rekey("thread:7");
    expect(focused).toEqual(["thread:7"]);
  });
});
