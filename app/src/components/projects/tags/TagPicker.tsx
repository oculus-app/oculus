import { useState, type ReactElement } from "react";
import { PropertyMenu, type PropertyMenuPlacement } from "@/components/ui/picker/PropertyMenu";
import type { PickerItem } from "@/components/ui/picker/usePickerList";
import { useTagCounts } from "@/hooks/data/useTagCounts";
import type { DbTaskTag } from "@/lib/planning/projects";
import { TagDot } from "./TagDot";

/** The registry as Tags picker rows: dot, name, and how many tasks carry it when any do. */
export function tagItems(tags: readonly DbTaskTag[], counts?: ReadonlyMap<number, number>): PickerItem[] {
  return tags.map((tag) => {
    const count = counts?.get(tag.id);
    return { id: String(tag.id), label: tag.name, icon: <TagDot color={tag.color} />, hint: count ? String(count) : undefined };
  });
}

/**
 * The Tags picker (`L`): a multi-select over the tag registry, `children`
 * being the trigger. A pick toggles and stays open; a query that names no
 * tag offers `Create "<query>"`, which makes the tag (or finds the one so
 * named) and selects it.
 */
export function TagPicker({
  tags,
  value,
  onChange,
  onCreate,
  children,
  ...placement
}: {
  tags: DbTaskTag[];
  /** The selected tag ids. */
  value: number[];
  onChange: (ids: number[]) => void;
  /** Makes the tag (or returns the one already named so); the picker selects it. */
  onCreate: (name: string) => Promise<DbTaskTag>;
  /** The trigger; optional when `open` is controlled. */
  children?: ReactElement;
} & PropertyMenuPlacement) {
  const [own, setOwn] = useState(false);
  const counts = useTagCounts(placement.open ?? own);

  return (
    <PropertyMenu
      {...placement}
      onOpenChange={(next) => {
        setOwn(next);
        placement.onOpenChange?.(next);
      }}
      trigger={children}
      placeholder="Change tags…"
      label="Tags"
      shortcut="L"
      emptyText="No tags yet. Type a name to create one."
      items={tagItems(tags, counts)}
      value={value.map(String)}
      onToggle={(id, on) => {
        const n = Number(id);
        onChange(on ? [...value, n] : value.filter((v) => v !== n));
      }}
      onCreate={async (name) => {
        const tag = await onCreate(name);
        if (!value.includes(tag.id)) onChange([...value, tag.id]);
      }}
    />
  );
}
