import { EditorView } from "@codemirror/view";

import { mono, muted } from "@/components/documents/editor/theme/tokens";

/** A code block's sides, drawn per line as one rounded box. */
const edge = "1px solid var(--color-border-subtle)";

/**
 * The composer's look: the chat's 13/16 text with no padding of its own, and
 * each code block (`blocks.ts`) a rounded box on the code surface, its code
 * 12/18 monospace. The scroller is the box: it grows a line at a time up to
 * `--composer-max` (the dock's 160px unless a `tall` cap is given) and holds
 * `--composer-min`, so its height never goes through React.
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
  ".cm-line.cm-cb": {
    background: "var(--color-surface)",
    borderLeft: edge,
    borderRight: edge,
    padding: "0 10px",
  },
  ".cm-line.cm-cb-head": {
    borderTop: edge,
    borderRadius: "8px 8px 0 0",
    padding: "4px 6px 2px",
    lineHeight: "20px",
  },
  ".cm-line.cm-cb-code, .cm-line.cm-cb-foot": {
    fontFamily: mono,
    fontSize: "12px",
    lineHeight: "18px",
    tabSize: "4",
  },
  ".cm-line.cm-cb-foot": {
    borderBottom: edge,
    borderRadius: "0 0 8px 8px",
    paddingBottom: "6px",
    color: muted,
  },
  // Hidden, the closing fence is the box's bottom edge alone.
  ".cm-line.cm-cb-foot-hidden": { fontSize: "0", lineHeight: "0", height: "8px", paddingBottom: "0" },
  ".cm-cb-header": { display: "inline-flex", verticalAlign: "top" },
  // An inline maths field keeps the text's 16px line box, as the rendering
  // it stands in for does: the note's 1.2 would make the line 0.75px taller
  // each time the field opens.
  ".cm-math-view:not(.cm-math-view-block)": { lineHeight: "inherit" },
});
