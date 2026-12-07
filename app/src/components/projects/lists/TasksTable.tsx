import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { usePaneTab, useTabId } from "@/components/tabs/TabContext";
import { useDockStore } from "@/stores/planning/dockStore";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Fold } from "@/components/ui/Fold";
import { GridTable } from "@/components/ui/table/GridTable";
import { TableGroup } from "@/components/ui/table/TableGroup";
import { useListKeys, type ListKey } from "@/hooks/ui/useListKeys";
import { useStoredSet } from "@/hooks/ui/useStoredState";
import { revealInScroller } from "@/lib/ui/scrollWithin";
import type { DbProject, DbTaskTag, DbTaskWithProject } from "@/lib/planning/projects";
import type { TasksDisplay } from "../display/settings";
import { InlineAdd } from "../fields/InlineAdd";
import { taskHref } from "../nav/taskHref";
import { listEntries, subtaskProgress, taskTree, type ListEntry } from "../tasks/taskTree";
import { groupTasks, type GroupSubject, type NewTaskInput, type TaskGroup } from "../tasks/taskGroups";
import type { TaskSort } from "../tasks/taskSort";
import type { TaskActions } from "../tasks/useTaskActions";
import type { ToolbarMenu } from "../tasks/useToolbarMenus";
import { deleteTargets } from "./bulkEdit";
import { DeleteTasksDialog } from "./DeleteTasksDialog";
import { bandStop, focusMark, listStops, resolveFocus, rowStop, rowTaskId, stepFocus, type FocusMark, type ListStop, type StopSection } from "./listFocus";
import { NO_SELECTION, selectionReducer } from "./selection";
import { BAR_CLEARANCE, SelectionBar, type BarPicker } from "./SelectionBar";
import type { PickerKind } from "./TaskCells";
import { TaskGroupMark } from "./TaskGroupMark";
import { TaskRow } from "./TaskRow";
import { TaskRowMenu, type RowMenuTarget } from "./TaskRowMenu";
import { TaskTableHeaders } from "./TaskTableHeaders";
import { columnIds, gridStyle } from "./tasksColumns";

/**
 * The Tasks table: one `GridTable` whose columns follow the Display settings
 * (Name, then the shown properties), in sticky bands by Display's grouping.
 * Rows arrive filtered and sorted. Nested, a subtask sits under its parent
 * in its own group, the parent repeated faded where it is not in that group
 * (`listEntries`). Not drag-reorderable: `position` only compares within one
 * project's column (`../tasks/universalTasks.ts`).
 *
 * One row or band at a time holds the list's focus (state here, not DOM
 * focus: the list's root holds that, so its keys arrive); the keys act on it
 * (`useListKeys`, docs/projects.md#the-tasks-list-answers-keys). Rows can be
 * selected by task id and edited together from `SelectionBar`; a right-click
 * opens `TaskRowMenu` on the row, or on the selection it is part of
 * (docs/projects.md#selection-and-the-bar).
 */

const COLS = "task-grid grid items-center gap-3 pr-5 pl-2";
/** `adding` for the new-task field at the top of a list with no bands to add in. */
const TOP_ADD = "\0top";

export function TasksTable({
  tasks,
  allTasks = tasks,
  projects,
  projectById,
  tags,
  tagById,
  display,
  onSort,
  empty,
  actions,
  footer,
  project,
  subjects,
  onAdd,
  bandsKey,
  onMenu,
}: {
  tasks: DbTaskWithProject[];
  footer?: ReactNode;
  /** A project's Tasks tab: its board's columns are the status bands. */
  project?: DbProject;
  /** Unfiltered tasks: progress counts hidden subtasks, and a context row
   *  can name a parent the filters hide. */
  allTasks?: DbTaskWithProject[];
  /** Archived included; `projectById` is the same list keyed by id. */
  projects: DbProject[];
  projectById: Map<number, DbProject>;
  tags: DbTaskTag[];
  tagById: Map<number, DbTaskTag>;
  /** Subject bands' names and order. */
  subjects?: readonly GroupSubject[];
  display: TasksDisplay;
  /** A click on a sortable header. */
  onSort: (sort: TaskSort) => void;
  empty: string | false;
  actions: TaskActions;
  /** A band's `+`: a task with that band's value. */
  onAdd?: (input: NewTaskInput) => void;
  /** Where the bands folded against their default are kept. */
  bandsKey: string;
  /** F and ⇧V: open the toolbar's Filter or Display menu. */
  onMenu?: (menu: ToolbarMenu) => void;
}) {
  const columns = useMemo(() => columnIds(display.properties), [display.properties]);
  const colsStyle = useMemo(() => gridStyle(columns), [columns]);
  // One clock per pass, so "Today" and "overdue" agree across rows.
  const now = useMemo(() => new Date(), [tasks]);
  const allById = useMemo(() => new Map(allTasks.map((t) => [t.id, t])), [allTasks]);
  const progressById = useMemo(() => new Map(taskTree(allTasks).map((node) => [node.task.id, subtaskProgress(node)])), [allTasks]);
  const nested = display.subtasks === "nested";

  const groups = useMemo(
    () => groupTasks(tasks, display.group, {
      projectById, tags, subjects, now: now.getTime(), columns: project?.columns,
      showEmpty: display.showEmptyGroups, emptyProjects: project ? [project] : undefined,
    }),
    [tasks, display.group, display.showEmptyGroups, projectById, tags, subjects, now, project],
  );

  // Bands whose fold differs from their default; Done and Canceled start folded.
  const [flipped, setFlipped] = useStoredSet(bandsKey);
  const bandKey = (group: TaskGroup) => `${display.group}:${group.key}`;
  const foldedByDefault = (group: TaskGroup) =>
    group.mark.kind === "status" && (group.mark.variant === "done" || group.mark.variant === "canceled");
  const bandOpen = (group: TaskGroup) => foldedByDefault(group) === flipped.has(bandKey(group));
  const flip = (group: TaskGroup) => setFlipped((prev) => {
    const next = new Set(prev);
    if (!next.delete(bandKey(group))) next.add(bandKey(group));
    return next;
  });

  const [foldedParents, setFoldedParents] = useState<ReadonlySet<number>>(new Set());
  const toggleParent = (id: number) => setFoldedParents((prev) => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const [adding, setAdding] = useState<string | null>(null);
  const banded = display.group !== "none";
  const toggleBand = (group: TaskGroup) => {
    if (adding === group.key) setAdding(null);
    flip(group);
  };

  const sections = useMemo<(StopSection<DbTaskWithProject> & { group: TaskGroup })[]>(
    () => groups.map((group) => ({
      key: group.key, group, banded, open: true, entries: listEntries(group.tasks, allById, nested),
    })),
    [groups, banded, allById, nested],
  );
  const shown = sections.map((section) => ({ ...section, open: !banded || bandOpen(section.group) || adding === section.key }));
  const stops = listStops(shown, (task) => !foldedParents.has(task.id));
  const groupByKey = new Map(groups.map((group) => [group.key, group]));

  const rootRef = useRef<HTMLDivElement>(null);
  const [mark, setMark] = useState<FocusMark | null>(null);
  const focused = resolveFocus(stops, mark);
  // Set by a key, so the focus it lands on is scrolled into view; a click's is already in view.
  const reveal = useRef(false);
  const focus = (stop: ListStop<DbTaskWithProject> | null, byKey = true) => {
    reveal.current = byKey;
    setMark(stop && focusMark(stop));
  };
  const [picker, setPicker] = useState<{ key: string; kind: PickerKind; onRow: boolean } | null>(null);
  // An edit can move the picker's row to another band (its tag unticked under
  // Tag grouping): the picker follows the task, and goes with one that leaves.
  useEffect(() => {
    if (!picker || stops.some((s) => s.key === picker.key)) return;
    const id = rowTaskId(picker.key);
    const now = stops.find((s) => s.kind === "row" && !s.context && s.task.id === id);
    setPicker(now ? { ...picker, key: now.key } : null);
    if (!now) rootRef.current?.focus({ preventScroll: true });
  }, [stops, picker]);

  const element = (key: string) =>
    [...(rootRef.current?.querySelectorAll<HTMLElement>("[data-list-key]") ?? [])].find((el) => el.dataset.listKey === key);
  useLayoutEffect(() => {
    if (!reveal.current || !focused) return;
    reveal.current = false;
    const el = element(focused.key);
    if (!el) return;
    // A row clears the band stuck over the rows above it.
    const band = focused.kind === "row" && banded ? el.closest("section")?.firstElementChild : null;
    revealInScroller(el, band instanceof HTMLElement ? band.offsetHeight : 0);
  });

  // By task id: a task under two tag bands or shown as a context parent is
  // selected in every copy. A task the filters, search or scope stop showing
  // (neither listed nor a context parent) leaves the selection.
  const [selectionState, select] = useReducer(selectionReducer, NO_SELECTION);
  const selection = selectionState.ids;
  const listed = useMemo(() => {
    const map = new Map(tasks.map((t) => [t.id, t]));
    for (const section of sections) {
      for (const entry of section.entries) {
        if (entry.context && !map.has(entry.task.id)) map.set(entry.task.id, entry.task);
      }
    }
    return map;
  }, [tasks, sections]);
  useEffect(() => select({ type: "keep", ids: new Set(listed.keys()) }), [listed]);
  const selected = useMemo(() => [...selection].flatMap((id) => listed.get(id) ?? []), [selection, listed]);
  const selectableRows = stops.flatMap((s) => (s.kind === "row" ? [{ key: s.key, id: s.task.id }] : []));
  const fallbackAnchor = focused?.kind === "row" ? focused.key : null;
  const rangeTo = (key: string) => select({ type: "range", target: key, rows: selectableRows, fallbackAnchor });
  const [barPicker, setBarPicker] = useState<BarPicker | null>(null);
  const [deleting, setDeleting] = useState<{ tasks: DbTaskWithProject[]; selection: boolean } | null>(null);
  const [menu, setMenu] = useState<{ stop: Extract<ListStop<DbTaskWithProject>, { kind: "row" }>; el: HTMLElement } | null>(null);

  const navigate = useNavigate();
  const { tabId, side } = usePaneTab();
  const pane = useTabId();
  useEffect(() => {
    if (side !== "main") return;
    useDockStore.getState().setSelected(pane, selected.map((t) => ({ id: t.id, title: t.title })));
  }, [pane, side, selected]);
  useEffect(() => {
    if (side !== "main") return;
    return () => useDockStore.getState().setSelected(pane, []);
  }, [pane, side]);
  const open = (task: DbTaskWithProject, newTab: boolean) => {
    const href = taskHref(task.project_id, task);
    if (newTab) void import("./openTask").then((m) => m.openInNewTab(href));
    else navigate(href);
  };
  const beside = (task: DbTaskWithProject) => {
    const href = taskHref(task.project_id, task);
    void import("./openTask").then((m) => {
      // The panel takes focus; the list keeps it, so J/K and Space go on working.
      if (m.toggleBeside(tabId, href)) requestAnimationFrame(() => rootRef.current?.focus({ preventScroll: true }));
    });
  };
  // A closing picker keeps focus while it fades out; the list takes it back
  // now, so a key pressed straight after is not lost in it.
  const reclaimFocus = () => {
    if (document.activeElement?.closest("[data-radix-popper-content-wrapper]")) rootRef.current?.focus({ preventScroll: true });
  };
  const row = (task: DbTaskWithProject, group: string, extra: Partial<Parameters<typeof TaskRow>[0]> = {}) => {
    const key = rowStop(group, task.id, extra.context);
    const own = picker?.key === key ? picker : null;
    return (
      <TaskRow
        key={key}
        listKey={key}
        focused={focused?.key === key}
        onFocusRow={() => focus(stops.find((s) => s.key === key) ?? null, false)}
        picker={own}
        onPicker={(kind) => {
          setPicker(kind ? { key, kind, onRow: false } : null);
          if (kind) focus(stops.find((s) => s.key === key) ?? null, false);
          else reclaimFocus();
        }}
        select={{
          selected: selection.has(task.id),
          onToggle: () => select({ type: "toggle", id: task.id, key }),
          onRange: () => rangeTo(key),
        }}
        task={task}
        progress={progressById.get(task.id)}
        properties={display.properties}
        cols={COLS}
        colsStyle={colsStyle}
        now={now}
        projects={projects}
        projectById={projectById}
        tags={tags}
        tagById={tagById}
        actions={actions}
        {...extra}
      />
    );
  };

  const entryRows = (group: string) => (entry: ListEntry<DbTaskWithProject>) => {
    const { task, context, children } = entry;
    if (children.length === 0) return [row(task, group, { context })];
    const open = context || !foldedParents.has(task.id);
    return [
      row(task, group, { context, fold: context ? undefined : { open, onToggle: () => toggleParent(task.id) } }),
      <Fold key={`kids:${rowStop(group, task.id, context)}`} open={open} className="divide-y divide-border-subtle">
        {children.map((child, i) => row(child, group, { tree: i === children.length - 1 ? "last" : "mid" }))}
      </Fold>,
    ];
  };

  const refocus = () => requestAnimationFrame(() => {
    const active = document.activeElement;
    if (!active || active === document.body) rootRef.current?.focus({ preventScroll: true });
  });

  const addRow = (label: string, preset: TaskGroup["preset"]) => (
    <div key="adding" style={colsStyle} className={`${COLS} h-[38px]`}>
      <span />
      {/* The field's text starts where titles do: past the glyph and gap, less its own padding. */}
      <div className="flex min-w-0 pl-[18px]">
        <InlineAdd
          label={label ? `New task in ${label}` : "New task"}
          placeholder="Task title"
          defaultEditing
          onAdd={(title) => onAdd?.({ ...preset, title })}
          onClose={() => {
            setAdding(null);
            refocus();
          }}
          inputClassName="h-7 py-0 text-[13px]"
        />
      </div>
    </div>
  );

  const keys = listKeys({
    focused,
    move: (delta) => {
      const next = stepFocus(stops, focused?.key ?? null, delta);
      if (!next) return false;
      focus(next);
    },
    extend: (delta) => {
      const from = focused?.key ?? null;
      let next = stepFocus(stops, from, delta);
      while (next && next.kind !== "row") {
        const after = stepFocus(stops, next.key, delta);
        if (!after || after.key === next.key) return false;
        next = after;
      }
      if (!next || next.key === from) return false;
      focus(next);
      rangeTo(next.key);
    },
    fold: (open) => {
      if (focused?.kind === "band") {
        const group = groupByKey.get(focused.group);
        if (!group || focused.open === open) return false;
        toggleBand(group);
      } else if (focused?.fold && focused.fold.open !== open) {
        toggleParent(focused.task.id);
      } else return false;
    },
    open,
    beside,
    selected: selected.length,
    toggle: (stop) => select({ type: "toggle", id: stop.task.id, key: stop.key }),
    pickSelection: (kind) => {
      if (kind === "project" && selected.every((t) => t.parent_id != null)) return false;
      setBarPicker({ kind });
    },
    pick: (stop, kind) => {
      // A column hidden by Display or the narrow grid places the picker by the row.
      const cell = element(stop.key)?.querySelector(`[data-cell="${kind}"]`);
      setPicker({ key: stop.key, kind, onRow: kind !== "status" && (!cell || cell.getClientRects().length === 0) });
    },
    add: () => {
      if (!onAdd) return false;
      const group = focused ? groupByKey.get(focused.group) : groups[0];
      // No bands (grouping None, or nothing listed yet): a task with no preset, at the top.
      if (!banded || !group) return setAdding(TOP_ADD);
      if (!group.preset) return false;
      setAdding(group.key);
    },
    menu: onMenu,
    clear: () => {
      if (selection.size > 0) return select({ type: "clear" });
      if (!mark) return false;
      setMark(null);
    },
  });
  useListKeys(rootRef, keys);

  // A right-click on a row opens its menu; anywhere else, none.
  const onContextMenu = (e: MouseEvent) => {
    const el = (e.target as Element).closest<HTMLElement>("[data-list-key]");
    const stop = el ? stops.find((s) => s.key === el.dataset.listKey) : undefined;
    if (!el || stop?.kind !== "row") return e.preventDefault();
    focus(stop, false);
    setMenu({ stop, el });
  };
  const inSelection = !!menu && selection.has(menu.stop.task.id);
  const menuTasks = inSelection ? selected : menu ? [menu.stop.task] : [];
  const menuTarget: RowMenuTarget = {
    count: menuTasks.length,
    selection: inSelection,
    context: !inSelection && (menu?.stop.context ?? false),
    noProject: menuTasks.every((t) => t.parent_id != null),
  };
  // After the menu has closed, so its focus handling is done with.
  const pickFromMenu = (kind: PickerKind) => requestAnimationFrame(() => {
    if (!menu) return;
    if (inSelection) setBarPicker({ kind, anchor: menu.el });
    else setPicker({ key: menu.stop.key, kind, onRow: true });
  });

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div ref={rootRef} tabIndex={0} data-dock-return onContextMenu={onContextMenu} className="task-table relative outline-none">
          <GridTable
            cols={COLS}
            colsStyle={colsStyle}
            stickyGroups={banded}
            header={<TaskTableHeaders columns={columns} sort={display.sort} onSort={onSort} />}
            empty={groups.length === 0 && adding !== TOP_ADD && empty}
          >
            {adding === TOP_ADD && addRow("", {})}
            {!banded ? (
              <div className="divide-y divide-border-subtle border-b border-border-subtle">
                {shown.flatMap((section) => section.entries.flatMap(entryRows(section.key)))}
              </div>
            ) : (
              shown.map(({ group, entries, open }) => (
                <TableGroup
                  key={group.key}
                  listKey={bandStop(group.key)}
                  focused={focused?.key === bandStop(group.key)}
                  label={group.label}
                  count={group.tasks.length}
                  icon={<TaskGroupMark mark={group.mark} />}
                  open={open}
                  onToggle={() => {
                    focus(stops.find((s) => s.key === bandStop(group.key)) ?? null, false);
                    toggleBand(group);
                  }}
                  onAdd={onAdd && group.preset ? () => setAdding(group.key) : undefined}
                  addLabel={`New task in ${group.label}`}
                >
                  {adding === group.key && addRow(group.label, group.preset)}
                  {entries.flatMap(entryRows(group.key))}
                </TableGroup>
              ))
            )}
            {footer}
            {groups.length > 0 && <div aria-hidden className={selected.length > 0 ? BAR_CLEARANCE : "h-16"} />}
          </GridTable>
          <SelectionBar
            tasks={selected}
            projects={projects}
            projectById={projectById}
            tags={tags}
            actions={actions}
            picker={selected.length > 0 ? barPicker : null}
            onPicker={(next) => {
              setBarPicker(next);
              if (!next) reclaimFocus();
            }}
            onClear={() => {
              select({ type: "clear" });
              rootRef.current?.focus({ preventScroll: true });
            }}
            onDelete={() => setDeleting({ tasks: selected, selection: true })}
          />
          <DeleteTasksDialog
            tasks={deleting?.tasks ?? null}
            allTasks={allTasks}
            onCancel={() => setDeleting(null)}
            onDelete={(list) => actions.deleteAll(deleteTargets(list))}
            onDone={() => {
              if (deleting?.selection) select({ type: "clear" });
              setDeleting(null);
            }}
          />
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          rootRef.current?.focus({ preventScroll: true });
        }}
      >
        {menu && (
          <TaskRowMenu
            target={menuTarget}
            onOpen={() => open(menu.stop.task, false)}
            onBeside={() => beside(menu.stop.task)}
            onNewTab={() => open(menu.stop.task, true)}
            onPick={pickFromMenu}
            onDelete={() => setDeleting({ tasks: menuTasks, selection: inSelection })}
          />
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

type Stop = ListStop<DbTaskWithProject>;
type Act = false | void;

/**
 * The list's key table (docs/projects.md#the-tasks-list-answers-keys). A
 * context parent takes only Enter and Space; a subtask's project is its
 * parent's, so ⇧P passes over it. With a selection, S, L, ⇧P and ⇧D open
 * the bar's pickers instead. An action returning `false` did nothing, and
 * the key goes on to the browser.
 */
function listKeys(on: {
  focused: Stop | null;
  move: (delta: 1 | -1) => Act;
  extend: (delta: 1 | -1) => Act;
  fold: (open: boolean) => Act;
  open: (task: DbTaskWithProject, newTab: boolean) => void;
  beside: (task: DbTaskWithProject) => void;
  /** How many tasks are selected; with any, the property keys act on them. */
  selected: number;
  toggle: (stop: Extract<Stop, { kind: "row" }>) => void;
  pickSelection: (kind: PickerKind) => Act;
  pick: (stop: Extract<Stop, { kind: "row" }>, kind: PickerKind) => void;
  add: () => Act;
  clear: () => Act;
  menu?: (menu: ToolbarMenu) => void;
}): ListKey[] {
  const { focused } = on;
  const row = focused?.kind === "row" ? focused : null;
  const editable = row && !row.context ? row : null;
  const pick = (kind: PickerKind) => (): Act => {
    if (on.selected > 0) return on.pickSelection(kind);
    if (!editable || (kind === "project" && editable.task.parent_id != null)) return false;
    on.pick(editable, kind);
  };
  return [
    { key: "ArrowDown", run: () => on.move(1) },
    { key: "j", run: () => on.move(1) },
    { key: "ArrowUp", run: () => on.move(-1) },
    { key: "k", run: () => on.move(-1) },
    { key: "ArrowDown", shift: true, run: () => on.extend(1) },
    { key: "j", shift: true, run: () => on.extend(1) },
    { key: "ArrowUp", shift: true, run: () => on.extend(-1) },
    { key: "k", shift: true, run: () => on.extend(-1) },
    { key: "ArrowLeft", run: () => on.fold(false) },
    { key: "ArrowRight", run: () => on.fold(true) },
    {
      key: "Enter",
      run: () => {
        if (focused?.kind === "band") return on.fold(!focused.open);
        if (!row) return false;
        on.open(row.task, false);
      },
    },
    { key: "Enter", mod: true, run: () => (row ? on.open(row.task, true) : false) },
    { key: "Space", run: () => (row ? on.beside(row.task) : false) },
    { key: "s", run: pick("status") },
    { key: "l", run: pick("tags") },
    { key: "p", shift: true, run: pick("project") },
    { key: "d", shift: true, run: pick("due") },
    { key: "x", run: () => (row ? on.toggle(row) : false) },
    { key: "c", run: () => on.add() },
    { key: "f", run: () => (on.menu ? on.menu("filter") : false) },
    { key: "v", shift: true, run: () => (on.menu ? on.menu("display") : false) },
    { key: "Escape", run: () => on.clear() },
  ];
}
