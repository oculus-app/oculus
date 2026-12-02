import { EditorView } from "@codemirror/view";

import { mono, muted } from "@/components/documents/editor/theme/tokens";

/** A code block's sides, drawn per line as one rounded box. */
const edge = "1px solid var(--color-border-subtle)";

/** The space between a code block and the text above or below it. */
const GAP = "6px";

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
  // Inline-block so CodeMirror's leading widget buffer and trailing `<br>` stay
  // on the same 16px line instead of splitting an empty box into three lines.
  "&.cm-composer-one-line .cm-placeholder": {
    display: "inline-block",
    maxWidth: "100%",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    verticalAlign: "top",
  },
  ".cm-line.cm-cb": {
    background: "var(--color-surface)",
    borderLeft: edge,
    borderRight: edge,
    padding: "0 10px",
  },
  // The head and foot draw their part of the box on a layer behind them, so
  // the gap to the text beside the block is the line's own padding, which
  // CodeMirror measures (a margin it would not).
  ".cm-line.cm-cb-head, .cm-line.cm-cb-foot": {
    position: "relative",
    isolation: "isolate",
    background: "none",
    borderLeft: "none",
    borderRight: "none",
  },
  ".cm-line.cm-cb-head::before, .cm-line.cm-cb-foot::before": {
    content: '""',
    position: "absolute",
    inset: "0",
    zIndex: "-1",
    background: "var(--color-surface)",
    border: edge,
  },
  ".cm-line.cm-cb-head": { padding: "4px 7px 2px", lineHeight: "20px" },
  ".cm-line.cm-cb-head::before": { borderBottom: "none", borderRadius: "8px 8px 0 0" },
  ".cm-line.cm-cb-head:not(:first-child)": { paddingTop: `calc(4px + ${GAP})` },
  ".cm-line.cm-cb-head:not(:first-child)::before": { top: GAP },
  ".cm-line.cm-cb-code, .cm-line.cm-cb-foot": {
    fontFamily: mono,
    fontSize: "12px",
    lineHeight: "18px",
    tabSize: "4",
  },
  ".cm-line.cm-cb-foot": { padding: "0 11px 6px", color: muted },
  ".cm-line.cm-cb-foot::before": { borderTop: "none", borderRadius: "0 0 8px 8px" },
  ".cm-line.cm-cb-foot:not(:last-child)": { paddingBottom: `calc(6px + ${GAP})` },
  ".cm-line.cm-cb-foot:not(:last-child)::before": { bottom: GAP },
  // Hidden, the closing fence is the box's bottom edge alone.
  ".cm-line.cm-cb-foot.cm-cb-foot-hidden": { fontSize: "0", lineHeight: "0", height: "8px", paddingBottom: "0" },
  ".cm-line.cm-cb-foot.cm-cb-foot-hidden:not(:last-child)": { height: `calc(8px + ${GAP})` },
  ".cm-cb-header": { display: "inline-flex", verticalAlign: "top" },
  // An inline maths field keeps the text's 16px line box, as the rendering
  // it stands in for does: the note's 1.2 would make the line 0.75px taller
  // each time the field opens.
  ".cm-math-view:not(.cm-math-view-block)": { lineHeight: "inherit" },
});
