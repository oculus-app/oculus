import { useMemo, type ReactElement } from "react";
import { User } from "@phosphor-icons/react";
import { SubjectIcon } from "@/components/subjects/SubjectIcon";
import { PropertyMenu, type PropertyMenuPlacement } from "@/components/ui/picker/PropertyMenu";
import type { PickerItem } from "@/components/ui/picker/usePickerList";
import type { Subject } from "@/lib/db";
import { displayCode, displayName } from "@/lib/format/format";

/** A subject as the Subject picker lists it. */
export type PickableSubject = Pick<Subject, "id" | "code" | "name" | "is_current">;

/** The Personal row's id (no subject); every other row's is the subject id. */
export const PERSONAL_SUBJECT = "personal";
export const PAST_SUBJECTS = "Past subjects";

/**
 * Subject picker rows: Personal, this term's subjects, then past terms' in a
 * `PAST_SUBJECTS` section the picker folds, each in `subjects` order. A row
 * is the subject's icon and name with its display code as the hint, and
 * matches the raw and display code as well as the name.
 */
export function subjectItems(subjects: readonly PickableSubject[]): PickerItem[] {
  const item = (s: PickableSubject, section?: string): PickerItem => ({
    id: String(s.id),
    label: displayName(s.name, s.code),
    icon: <SubjectIcon code={s.code} size={14} />,
    hint: displayCode(s.code),
    keywords: [displayCode(s.code), s.code],
    section,
  });
  return [
    { id: PERSONAL_SUBJECT, label: "Personal", icon: <User size={14} className="text-muted-foreground" />, keywords: ["No subject"] },
    ...subjects.filter((s) => s.is_current).map((s) => item(s)),
    ...subjects.filter((s) => !s.is_current).map((s) => item(s, PAST_SUBJECTS)),
  ];
}

/**
 * The Subject picker: which subject a project belongs to, `children` being
 * the trigger. Picking closes and calls `onPick` (`null` is Personal); the
 * current value only closes.
 */
export function SubjectPicker({
  subjects,
  value,
  onPick,
  children,
  ...placement
}: {
  subjects: readonly PickableSubject[];
  /** `null` is Personal. */
  value: number | null;
  onPick: (subjectId: number | null) => void;
  /** The trigger; optional when `open` is controlled. */
  children?: ReactElement;
} & PropertyMenuPlacement) {
  const items = useMemo(() => subjectItems(subjects), [subjects]);
  return (
    <PropertyMenu
      {...placement}
      trigger={children}
      placeholder="Change subject…"
      label="Subject"
      width={300}
      foldable={[PAST_SUBJECTS]}
      items={items}
      value={value == null ? PERSONAL_SUBJECT : String(value)}
      onPick={(id) => onPick(id === PERSONAL_SUBJECT ? null : Number(id))}
    />
  );
}
