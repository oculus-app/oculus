import { EditorView } from "@codemirror/view";

/** macOS reports arrow and function keys as private-use characters
 *  (→ is U+F703); WebKit can deliver one as typed text, which shows as a
 *  missing-glyph box. A key is never text, so none is inserted. */
export const noFunctionKeyText = EditorView.inputHandler.of((_view, _from, _to, text) => /^[\uF700-\uF8FF]+$/.test(text));
