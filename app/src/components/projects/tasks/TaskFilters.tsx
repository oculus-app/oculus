import { useState, type ReactNode } from "react";
import { ArrowLeft, User } from "@phosphor-icons/react";
import { FilterButton } from "@/components/ui/filter/FilterMenu";
import { ChipPart, SentenceChip, SentenceChipRow } from "@/components/ui/filter/SentenceChip";
import { KeyCap } from "@/components/ui/KeyCap";
import { PropertyMenu } from "@/components/ui/picker/PropertyMenu";
import { SubjectIcon } from "@/components/subjects/SubjectIcon";
import { displayCode } from "@/lib/format/format";
import { ProjectIcon } from "../icons/ProjectIcon";
import { TagChip } from "../tags/TagChip";
import { TaskGlyph } from "./TaskMarks";
import { ToolbarKey } from "./TaskToolbar";
import { columnVariant } from "./columnVariant";
import { chipOp, dueText, FIELD_LABELS, nextOp, parseValueKey, valuesText } from "./filterFields";
import { applyTypedValue, fieldIcon, fieldListItems, useValuesMenu, type FilterScope } from "./filterItems";
import { activeFilterCount, appliedFields, clearField, type FilterField, type TaskFilter } from "./filterRules";

export type { FilterScope } from "./filterItems";

type Props = { filter: TaskFilter; onChange: (next: TaskFilter) => void; scope: FilterScope };

/**
 * The toolbar's Filter pill. Its popover lists the fields; picking one swaps
 * the same popover to that field's values, and Esc or the back line returns.
 * Typing matches values too ("todo", a tag's name), and picking one applies
 * it at once. `open` + `onOpenChange` let a key open it from outside.
 */
export function TaskFilterMenu({ filter, onChange, scope, open, onOpenChange, shortcut }: Props & {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The list key that opens it, drawn on the pill; only where it is bound. */
  shortcut?: string;
}) {
  const [own, setOwn] = useState(false);
  const [field, setField] = useState<FilterField | null>(null);
  const [values, resetValues] = useValuesMenu(field ?? scope.fields[0], filter, onChange, scope);
  const setOpen = (next: boolean) => {
    if (open === undefined) setOwn(next);
    onOpenChange?.(next);
    if (!next) {
      setField(null);
      resetValues();
    }
  };
  const back = () => {
    setField(null);
    resetValues();
  };
  const placement = { trigger: <FilterButton count={activeFilterCount(filter)} end={shortcut && <ToolbarKey>{shortcut}</ToolbarKey>} />, open: open ?? own, onOpenChange: setOpen, align: "end" as const };

  if (field) {
    return (
      <PropertyMenu
        {...values}
        {...placement}
        listKey={field}
        escapeTo={back}
        footer={
          <button type="button" onClick={back} className="-ml-1 flex cursor-pointer items-center gap-1.5 rounded px-1 hover:text-foreground">
            <ArrowLeft size={12} />
            All filters
            <KeyCap>esc</KeyCap>
          </button>
        }
      />
    );
  }
  return (
    <PropertyMenu
      {...placement}
      listKey="fields"
      items={fieldListItems(scope, filter)}
      value={null}
      placeholder="Filter…"
      label="Filter by"
      footer={scope.note}
      onPick={(id) => {
        const typed = parseValueKey(id);
        if (!typed) {
          setField(id as FilterField);
          return false;
        }
        onChange(applyTypedValue(filter, typed.field, typed.id, scope));
      }}
    />
  );
}

/** The applied filters as sentence chips under the toolbar, then Clear;
 *  nothing at all while no filter is applied. */
export function TaskFilterChips({ filter, onChange, scope }: Props) {
  const fields = appliedFields(filter).filter((f) => scope.fields.includes(f));
  if (fields.length === 0) return null;
  return (
    <SentenceChipRow onClear={() => onChange(fields.reduce(clearField, filter))}>
      {fields.map((field) => <FieldChip key={field} field={field} filter={filter} onChange={onChange} scope={scope} />)}
    </SentenceChipRow>
  );
}

function FieldChip({ field, filter, onChange, scope }: Props & { field: FilterField }) {
  const [values, resetValues] = useValuesMenu(field, filter, onChange, scope);
  const next = nextOp(filter, field);
  const op = chipOp(filter, field);
  return (
    <SentenceChip
      icon={fieldIcon(field, 13)}
      field={FIELD_LABELS[field]}
      op={next ? <ChipPart aria-label={`${FIELD_LABELS[field]} ${op}: change`} onClick={() => onChange(next)}>{op}</ChipPart> : op}
      value={
        <PropertyMenu
          {...values}
          onOpenChange={(on) => !on && resetValues()}
          trigger={<ChipPart aria-label={`${FIELD_LABELS[field]}: change values`}><ChipValues field={field} filter={filter} scope={scope} /></ChipPart>}
        />
      }
      onRemove={() => onChange(clearField(filter, field))}
    />
  );
}

/** A chip's values: one or two drawn with their glyphs, more as "3 tags". */
function ChipValues({ field, filter, scope }: { field: FilterField; filter: TaskFilter; scope: FilterScope }) {
  const parts: { key: string; name: string; node: ReactNode }[] = [];
  if (field === "status") {
    for (const id of filter.status) {
      const column = scope.columns.find((c) => c.id === id);
      if (column) parts.push({ key: id, name: column.name, node: <><TaskGlyph variant={columnVariant(scope.columns, id)} size={13} />{column.name}</> });
    }
  } else if (field === "tags") {
    for (const id of filter.tags) {
      const tag = scope.tags.find((t) => t.id === id);
      if (tag) parts.push({ key: String(id), name: tag.name, node: <TagChip tag={tag} /> });
    }
  } else if (field === "project") {
    for (const choice of filter.projects) {
      const project = choice === "unfiled" ? null : scope.projects?.find((p) => p.id === choice);
      const name = choice === "unfiled" ? "No project" : project?.name ?? "Unknown project";
      parts.push({ key: String(choice), name, node: <>{project && <ProjectIcon project={project} size={13} />}<span className="truncate">{name}</span></> });
    }
  } else if (field === "subject") {
    const personal = filter.subject === "personal";
    const name = personal ? "Personal" : displayCode(filter.subject);
    parts.push({ key: filter.subject, name, node: <>{personal ? <User size={13} className="text-muted-foreground" /> : <SubjectIcon code={filter.subject} size={13} />}{name}</> });
  } else {
    const name = field === "due" ? dueText(filter) : "shown";
    parts.push({ key: field, name, node: name });
  }
  const text = valuesText(field, parts.map((p) => p.name));
  if (parts.length > 2) return <span className="truncate">{text}</span>;
  return (
    <span className="flex min-w-0 items-center gap-1.5" title={text}>
      {parts.map((p) => <span key={p.key} className="flex min-w-0 items-center gap-1.5">{p.node}</span>)}
    </span>
  );
}
