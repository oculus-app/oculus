// What the composer's CodeMirror editor reads of a page that a linkedom
// document lacks: a selection, focus, ranges and rects. Enough for it to mount
// and take keys; layout reads as zero.

import { EditorView } from "@codemirror/view";

type Dom = { window: Record<string, unknown> & { Element: { prototype: object } }; document: Record<string, unknown> };

const rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };

export function shimEditorDom(dom: Dom) {
  const doc = dom.document as Record<string, unknown> & { createRange?: () => unknown };
  const fill = (target: Record<string, unknown>, values: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(values)) if (target[k] === undefined) target[k] = v;
  };
  fill(doc, { getSelection: () => null, hasFocus: () => false });
  const own = doc.createRange?.bind(doc);
  doc.createRange = () => {
    const range = (own?.() ?? {}) as Record<string, unknown>;
    fill(range, {
      setStart() {},
      setEnd() {},
      collapse() {},
      selectNodeContents() {},
      getClientRects: () => [],
      getBoundingClientRect: () => rect,
    });
    return range;
  };
  fill(dom.window, { getSelection: () => null });
  // Read by `instanceof` when measuring; nothing here is one.
  fill(globalThis as unknown as Record<string, unknown>, { Window: class {} });
  // The tests' stand-in observer; CodeMirror also flushes it.
  for (const Observer of [globalThis.MutationObserver, dom.window.MutationObserver]) {
    const proto = (Observer as { prototype?: Record<string, unknown> } | undefined)?.prototype;
    if (proto) fill(proto, { takeRecords: () => [] });
  }
  fill(dom.window.Element.prototype as Record<string, unknown>, {
    getBoundingClientRect: () => rect,
    getClientRects: () => [],
    scrollIntoView() {},
  });
}

/** A keydown on the editor's text box, as the browser would send it. */
export function keydown(dom: Dom, el: Element, key: string, held: object = {}) {
  const Event = dom.window.Event as unknown as new (type: string, init: object) => Event;
  const event = new Event("keydown", { bubbles: true, cancelable: true });
  Object.assign(event, { key, keyCode: key === "Enter" ? 13 : 0, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, repeat: false, ...held });
  el.dispatchEvent(event);
}

/** Text typed at the caret of the editor holding `el`, a character at a time
 *  through its input handlers, as a typed DOM edit reaches them. */
export function typeText(el: Element, text: string) {
  const view = EditorView.findFromDOM(el as HTMLElement);
  if (!view) throw new Error("no editor");
  for (const ch of text) {
    const { from, to } = view.state.selection.main;
    const insert = () => view.state.update({ changes: { from, to, insert: ch }, selection: { anchor: from + ch.length }, userEvent: "input.type" });
    if (!view.state.facet(EditorView.inputHandler).some((handle) => handle(view, from, to, ch, insert))) view.dispatch(insert());
  }
}
