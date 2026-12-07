import { anyRowTaskId } from "./listFocus";

/**
 * The Tasks list's selection: a set of task ids (so a task drawn under two
 * tag bands is selected in both), plus the row `anchor` that ⇧-click extends
 * from and the `base` / `op` from that anchor so adjusting a ⇧-range stays
 * honest without dropping earlier picks. `keep` drops ids the list no longer
 * shows. Every action returns the same object when nothing changed, so React
 * skips the render.
 */
export interface SelectionState {
  ids: ReadonlySet<number>;
  /** Visual row key (`listKey`) the last toggle anchored on. */
  anchor: string | null;
  /** Selection right before `anchor` was toggled; a ⇧-range builds on it. */
  base: ReadonlySet<number>;
  /** Whether a ⇧-range from `anchor` adds or removes rows. */
  op: "add" | "remove";
}

export interface SelectableRow {
  key: string;
  id: number;
}

export type SelectionAction =
  | { type: "toggle"; id: number; key?: string | null }
  | { type: "range"; target: string; rows: readonly SelectableRow[]; fallbackAnchor?: string | null }
  | { type: "clear" }
  | { type: "keep"; ids: ReadonlySet<number> };

const EMPTY_IDS: ReadonlySet<number> = new Set();

export const NO_SELECTION: SelectionState = {
  ids: EMPTY_IDS,
  anchor: null,
  base: EMPTY_IDS,
  op: "add",
};

export function selectionReducer(state: SelectionState, action: SelectionAction): SelectionState {
  switch (action.type) {
    case "toggle": {
      const had = state.ids.has(action.id);
      const ids = new Set(state.ids);
      if (had) ids.delete(action.id);
      else ids.add(action.id);
      return {
        ids,
        anchor: action.key ?? null,
        base: state.ids,
        op: had ? "remove" : "add",
      };
    }
    case "range": {
      const targetIdx = action.rows.findIndex((r) => r.key === action.target);
      if (targetIdx < 0) return state;
      const anchorIdx = state.anchor != null ? action.rows.findIndex((r) => r.key === state.anchor) : -1;
      const fallbackIdx =
        anchorIdx < 0 && action.fallbackAnchor != null
          ? action.rows.findIndex((r) => r.key === action.fallbackAnchor)
          : -1;
      const startIdx = anchorIdx >= 0 ? anchorIdx : fallbackIdx;
      if (startIdx < 0) {
        const id = action.rows[targetIdx].id;
        const ids = new Set(state.ids);
        ids.add(id);
        return { ids, anchor: action.target, base: state.ids, op: "add" };
      }
      const fromAnchor = anchorIdx >= 0 && state.ids.size > 0;
      const op = fromAnchor ? state.op : "add";
      const base = fromAnchor ? state.base : state.ids;
      const ids = new Set(base);
      const step = startIdx <= targetIdx ? 1 : -1;
      for (let i = startIdx; ; i += step) {
        if (op === "add") ids.add(action.rows[i].id);
        else ids.delete(action.rows[i].id);
        if (i === targetIdx) break;
      }
      return { ids, anchor: action.rows[startIdx].key, base, op };
    }
    case "clear":
      return state.ids.size === 0 && state.anchor == null ? state : NO_SELECTION;
    case "keep": {
      const idsClean = [...state.ids].every((id) => action.ids.has(id));
      const baseClean = [...state.base].every((id) => action.ids.has(id));
      const anchorId = state.anchor != null ? anyRowTaskId(state.anchor) : null;
      const anchorClean = state.anchor == null || (anchorId != null && action.ids.has(anchorId));
      if (idsClean && baseClean && anchorClean) return state;
      const ids = idsClean ? state.ids : new Set([...state.ids].filter((id) => action.ids.has(id)));
      const base = baseClean ? state.base : new Set([...state.base].filter((id) => action.ids.has(id)));
      return { ids, anchor: anchorClean ? state.anchor : null, base, op: state.op };
    }
  }
}
