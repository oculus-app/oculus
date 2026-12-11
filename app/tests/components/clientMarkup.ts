import { parseHTML } from "linkedom";
import { act, type ReactElement } from "react";
import { restoreGlobals } from "./restoreGlobals";

/**
 * A client render's markup under linkedom, for a component that reads a
 * store: a server render reads a zustand store's initial state, never its
 * current one. `install` before importing what reads `window` as it loads.
 */
export function clientMarkup() {
  const dom = parseHTML("<!doctype html><html><body></body></html>");
  const noop = class { observe() {} unobserve() {} disconnect() {} };
  const globals = {
    window: dom.window,
    document: dom.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    MutationObserver: noop,
    ResizeObserver: noop,
    IntersectionObserver: noop,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  return {
    install: () => Object.assign(globalThis, globals),
    restore: () => restoreGlobals(globals, previous),
    async render(element: ReactElement): Promise<string> {
      const { createRoot } = await import("react-dom/client");
      const host = document.body.appendChild(document.createElement("div"));
      const root = createRoot(host);
      await act(async () => root.render(element));
      const html = host.innerHTML;
      await act(async () => root.unmount());
      host.remove();
      return html;
    },
  };
}
