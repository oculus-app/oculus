import { EditorView } from "@codemirror/view";

/** Focuses a composer's text box with the caret at its end (`atEnd`), or
 *  where it was; WebKit would put a focused editable's caret at its start.
 *  Any other field is just focused. */
export function placeCaretAtEnd(el: HTMLElement, atEnd = true) {
  const view = EditorView.findFromDOM(el);
  if (!view) {
    el.focus();
    return;
  }
  view.focus();
  if (atEnd) view.dispatch({ selection: { anchor: view.state.doc.length }, scrollIntoView: true });
}

/** The text box under `root` focused, its caret at the end (`atEnd`). */
export function focusTextBox(root: HTMLElement | null, atEnd = true) {
  const box = root?.querySelector<HTMLElement>('[role="textbox"]');
  if (box) placeCaretAtEnd(box, atEnd);
}
