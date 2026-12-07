import { User } from "@phosphor-icons/react";
import type { PickerItem } from "@/components/ui/picker/usePickerList";
import { displayCode, displayName } from "@/lib/format/format";
import { PERSONAL_KEY } from "@/lib/planning/calendar/subjectFilter";
import { SubjectIcon } from "./SubjectIcon";

/** The folded section past terms' subjects sit in. */
export const PAST_SUBJECTS = "Past subjects";

/** A subject as a `PropertyMenu` row: its icon and code, found by name too. */
export function subjectPickerItem(s: { code: string; name: string }, hint?: string, section?: string): PickerItem {
  return {
    id: s.code,
    label: displayCode(s.code),
    icon: <SubjectIcon code={s.code} size={14} />,
    hint,
    keywords: [displayName(s.name, s.code), s.code],
    section,
  };
}

/** Personal, the row for no subject. */
export function personalPickerItem(hint?: string): PickerItem {
  return { id: PERSONAL_KEY, label: "Personal", icon: <User size={14} className="text-muted-foreground" />, keywords: ["No subject"], hint };
}

/** A picked subject (a full code, or {@link PERSONAL_KEY}) as a chip draws it. */
export function SubjectValue({ id }: { id: string }) {
  const personal = id === PERSONAL_KEY;
  return (
    <>
      {personal ? <User size={13} className="shrink-0 text-muted-foreground" /> : <SubjectIcon code={id} size={13} />}
      {personal ? "Personal" : displayCode(id)}
    </>
  );
}

/** A picked subject's name as a chip's text says it. */
export const subjectValueName = (id: string) => (id === PERSONAL_KEY ? "Personal" : displayCode(id));
