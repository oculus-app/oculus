/**
 * The Tasks list's selection: a set of task ids, so a task drawn under two
 * tag bands is selected in both. `keep` drops the ids the list no longer
 * shows (a filter, the search or the scope moved them out). Every action
 * returns the same set when nothing changed, so React skips the render.
 */
export type Selection = ReadonlySet<number>;

export type SelectionAction =
  | { type: "toggle"; id: number }
  | { type: "clear" }
  | { type: "keep"; ids: ReadonlySet<number> };

export const NO_SELECTION: Selection = new Set();

export function selectionReducer(state: Selection, action: SelectionAction): Selection {
  switch (action.type) {
    case "toggle": {
      const next = new Set(state);
      if (!next.delete(action.id)) next.add(action.id);
      return next;
    }
    case "clear":
      return state.size === 0 ? state : NO_SELECTION;
    case "keep": {
      if ([...state].every((id) => action.ids.has(id))) return state;
      return new Set([...state].filter((id) => action.ids.has(id)));
    }
  }
}
