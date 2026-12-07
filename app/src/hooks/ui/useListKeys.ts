import { useEffect, useRef, type RefObject } from "react";
import { isMac } from "@/lib/platform";

/**
 * Single keys for a list (J/K, S, Enter…), bound on the list's own element,
 * never the window: only events from inside it arrive, so two lists on screen
 * each answer for themselves and a portalled picker's keys never reach either.
 * Typing is never taken: an event from a text field, contenteditable,
 * CodeMirror or an open popover, menu or dialog is left alone, as is one
 * held with ⌘/⌃/⌥ unless its binding asks, and IME composition.
 * docs/ui.md#a-list-answers-single-keys.
 */

export interface ListKey {
  /** `KeyboardEvent.key`, letters in either case; "Space" for the space bar. */
  key: string;
  /** ⇧ must be held; otherwise it must not be. */
  shift?: boolean;
  /** ⌘ on macOS, ⌃ elsewhere, must be held; otherwise neither may be. */
  mod?: boolean;
  /** Return `false` to leave the event to the browser. */
  run: (event: KeyboardEvent) => void | false;
}

/** The parts of a `KeyboardEvent` the match reads. */
export interface KeyLike {
  key: string;
  shiftKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
}

/**
 * Where an event came from: the list itself (or a non-control in it), a
 * control in it (a button or link, which keeps Enter and Space), somewhere
 * text is typed, or an open popover, menu or dialog.
 */
export type KeyTarget = "list" | "control" | "editable" | "layer";

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), .cm-editor';
const LAYER = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]';
const CONTROL = 'button, a[href], [role="button"], [role="checkbox"], [role="menuitem"], [role="tab"]';

export function keyTarget(target: EventTarget | null, root: Element): KeyTarget {
  if (!target || typeof (target as Element).closest !== "function") return "list";
  const el = target as Element;
  if (el.closest(EDITABLE)) return "editable";
  if (el.closest(LAYER)) return "layer";
  const control = el.closest(CONTROL);
  return control && control !== root && root.contains(control) ? "control" : "list";
}

/** The binding `event` triggers, or null. Pure: the hook supplies `target`. */
export function matchListKey(
  event: KeyLike,
  bindings: readonly ListKey[],
  target: KeyTarget,
  mac = isMac,
): ListKey | null {
  if (target === "editable" || target === "layer") return null;
  // 229 is the key code every event carries while an IME composes.
  if (event.isComposing || event.keyCode === 229) return null;
  if (event.altKey) return null;
  const key = event.key === " " ? "Space" : event.key;
  if (target === "control" && (key === "Enter" || key === "Space")) return null;
  const mod = mac ? !!event.metaKey : !!event.ctrlKey;
  // The other of ⌘/⌃ is never part of a binding.
  if (mac ? event.ctrlKey : event.metaKey) return null;
  const lower = key.length === 1 ? key.toLowerCase() : key;
  return (
    bindings.find((b) =>
      (b.key.length === 1 ? b.key.toLowerCase() : b.key) === lower &&
      !!b.shift === !!event.shiftKey &&
      !!b.mod === mod,
    ) ?? null
  );
}

/** Binds `bindings` on `ref`'s element. They may change every render. */
export function useListKeys(ref: RefObject<HTMLElement | null>, bindings: readonly ListKey[]): void {
  const latest = useRef(bindings);
  latest.current = bindings;
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const binding = matchListKey(event, latest.current, keyTarget(event.target, root));
      if (!binding || binding.run(event) === false) return;
      event.preventDefault();
      event.stopPropagation();
    };
    root.addEventListener("keydown", onKey);
    return () => root.removeEventListener("keydown", onKey);
  }, [ref]);
}
