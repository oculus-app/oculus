import { EditorView } from "@codemirror/view";

import { endOffset } from "./ctx";

/** Focuses a composer's text box with the caret at its end (`atEnd`; in
 *  its code when it ends with a block), or where it was; WebKit would put a
 *  focused editable's caret at its start.
 *  Any other field is just focused. */
export function placeCaretAtEnd(el: HTMLElement, atEnd = true) {
  const view = EditorView.findFromDOM(el);
  if (!view) {
    el.focus();
    return;
  }
  view.focus();
  if (atEnd) view.dispatch({ selection: { anchor: endOffset(view.state.doc.toString()) }, scrollIntoView: true });
}

/** The text box under `root` focused, its caret at the end (`atEnd`). */
export function focusTextBox(root: HTMLElement | null, atEnd = true) {
  const box = root?.querySelector<HTMLElement>('[role="textbox"]');
  if (box) placeCaretAtEnd(box, atEnd);
}
