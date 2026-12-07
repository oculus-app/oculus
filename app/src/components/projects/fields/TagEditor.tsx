import { useRef } from "react";
import { Tag } from "@phosphor-icons/react";
import { PropertyButton } from "@/components/ui/picker/PropertyButton";
import { createTaskTag, type DbTaskTag } from "@/lib/planning/projects";
import { useTaskTags } from "@/hooks/data/useTaskTags";
import { TagPicker } from "../tags/TagPicker";
import { TagChip } from "../tags/TagChip";

/**
 * A project's tags: one property button drawing them as chips, opening the
 * Tags picker over the registry tasks share. The project stores names, so
 * picks map ids back to names.
 */
export function TagEditor({ tags, onChange }: {
  tags: string[];
  onChange: (tags: string[]) => void;
}) {
  const { tags: registry } = useTaskTags();
  // TagPicker selects a new id before its registry refresh has rendered.
  const pending = useRef<DbTaskTag | null>(null);
  const names = new Set(tags.map(t => t.toLowerCase()));
  const chosen = registry.filter(t => names.has(t.name.toLowerCase()));
  return <TagPicker tags={registry} value={chosen.map(t => t.id)}
    onChange={ids => onChange(ids.flatMap(id => {
      const tag = registry.find(t => t.id === id) ?? (pending.current?.id === id ? pending.current : null);
      return tag ? [tag.name] : [];
    }))}
    onCreate={async name => {
      const tag = await createTaskTag(name);
      pending.current = tag;
      return tag;
    }}>
    <PropertyButton title="Tags" aria-label={chosen.length ? `Tags: ${chosen.map(t => t.name).join(", ")}` : "Add tags"}
      icon={chosen.length ? undefined : <Tag size={14} className="text-muted-foreground" />}
      className={chosen.length ? undefined : "text-muted-foreground"}>
      {chosen.length
        ? <span className="flex min-w-0 items-center gap-1">{chosen.map(tag => <TagChip key={tag.id} tag={tag} />)}</span>
        : "Add tags"}
    </PropertyButton>
  </TagPicker>;
}
