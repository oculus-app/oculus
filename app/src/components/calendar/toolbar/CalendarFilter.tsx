import { GraduationCap } from "@phosphor-icons/react";
import { FilterButton } from "@/components/ui/filter/FilterMenu";
import { ChipPart, SentenceChip, SentenceChipRow } from "@/components/ui/filter/SentenceChip";
import { PropertyMenu, type PropertyMenuPlacement } from "@/components/ui/picker/PropertyMenu";
import type { PickerItem } from "@/components/ui/picker/usePickerList";
import {
  PAST_SUBJECTS,
  personalPickerItem,
  subjectPickerItem,
  SubjectValue,
  subjectValueName,
} from "@/components/subjects/subjectPickerItems";
import { NO_SUBJECT_FILTER, PERSONAL_KEY, type CalSubjectFilter, type filterSubjects } from "@/lib/planning/calendar";

/** What the subject menu lists, and each key's count in the period on screen. */
export interface CalFilterScope {
  listed: ReturnType<typeof filterSubjects>;
  counts: ReadonlyMap<string, number>;
}

type Props = { filter: CalSubjectFilter; onChange: (next: CalSubjectFilter) => void; scope: CalFilterScope };

/** This term's subjects, Personal, then past terms' folded. */
function subjectItems({ listed, counts }: CalFilterScope): PickerItem[] {
  const hint = (key: string) => (counts.get(key) ? String(counts.get(key)) : undefined);
  return [
    ...listed.current.map((s) => subjectPickerItem(s, hint(s.code))),
    ...(listed.personal ? [personalPickerItem(hint(PERSONAL_KEY))] : []),
    ...listed.past.map((s) => subjectPickerItem(s, hint(s.code), PAST_SUBJECTS)),
  ];
}

function subjectMenu({ filter, onChange, scope }: Props) {
  return {
    items: subjectItems(scope),
    value: filter.subjects,
    onToggle: (id: string, on: boolean) =>
      onChange({ ...filter, subjects: on ? [...filter.subjects, id] : filter.subjects.filter((x) => x !== id) }),
    placeholder: "Filter by subject…",
    label: "Subject",
    foldable: [PAST_SUBJECTS],
  };
}

/**
 * The toolbar's Filter pill. With one field, Subject, it opens straight on
 * the subjects: a list of one field would be a click that chooses nothing.
 * `open` + `onOpenChange` come from `useToolbarMenus`.
 */
export function CalendarFilterMenu(props: Props & Pick<PropertyMenuPlacement, "open" | "onOpenChange">) {
  return (
    <PropertyMenu
      {...subjectMenu(props)}
      trigger={<FilterButton count={props.filter.subjects.length ? 1 : 0} />}
      open={props.open}
      onOpenChange={props.onOpenChange}
      align="end"
    />
  );
}

/** The applied filter as a sentence chip under the toolbar, then Clear;
 *  nothing while no subject is picked. */
export function CalendarFilterChips(props: Props) {
  const { filter, onChange } = props;
  if (filter.subjects.length === 0) return null;
  const many = filter.subjects.length > 1;
  const op = filter.not ? (many ? "is none of" : "is not") : many ? "is any of" : "is";
  const names = filter.subjects.map(subjectValueName);
  const text = names.length > 2 ? `${names.length} subjects` : names.join(", ");
  return (
    <SentenceChipRow onClear={() => onChange(NO_SUBJECT_FILTER)}>
      <SentenceChip
        icon={<GraduationCap size={13} />}
        field="Subject"
        op={<ChipPart aria-label={`Subject ${op}: change`} onClick={() => onChange({ ...filter, not: !filter.not })}>{op}</ChipPart>}
        value={
          <PropertyMenu
            {...subjectMenu(props)}
            trigger={
              <ChipPart aria-label="Subject: change values">
                {names.length > 2 ? (
                  <span className="truncate">{text}</span>
                ) : (
                  <span className="flex min-w-0 items-center gap-2" title={text}>
                    {filter.subjects.map((id) => (
                      <span key={id} className="flex min-w-0 items-center gap-1.5"><SubjectValue id={id} /></span>
                    ))}
                  </span>
                )}
              </ChipPart>
            }
          />
        }
        onRemove={() => onChange(NO_SUBJECT_FILTER)}
      />
    </SentenceChipRow>
  );
}
