import { EditorView } from "@codemirror/view";

import { mono, muted } from "@/components/documents/editor/theme/tokens";

/**
 * The composer's look: the chat's 13/16 text, or 12/18 monospace in a code
 * box, with no padding of its own. The scroller is the box: it grows a line
 * at a time up to `--composer-max` (the dock's 160px unless a `tall` cap is
 * given) and holds `--composer-min`, so its height never goes through React.
 */
export const composerTheme = EditorView.theme({
  "&": { color: "inherit", fontSize: "13px", lineHeight: "16px" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "inherit",
    lineHeight: "inherit",
    maxHeight: "var(--composer-max, 160px)",
    minHeight: "var(--composer-min, 16px)",
    overflowX: "hidden",
    overflowY: "auto",
  },
  ".cm-content": {
    padding: "0",
    minHeight: "var(--composer-min, 16px)",
    caretColor: "currentColor",
    userSelect: "text",
    WebkitUserSelect: "text",
  },
  ".cm-line": { padding: "0" },
  ".cm-placeholder": { color: muted },
  "&.cm-composer-one-line .cm-placeholder": {
    display: "block",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  "&.cm-composer-code": { fontSize: "12px", lineHeight: "18px" },
  "&.cm-composer-code .cm-scroller": { fontFamily: mono, tabSize: "4" },
});
