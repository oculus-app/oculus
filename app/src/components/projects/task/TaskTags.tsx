import { useRef, useState, type MouseEvent } from "react";
import { Plus } from "@phosphor-icons/react";
import { TagChip } from "@/components/projects/tags/TagChip";
import { TagPicker } from "@/components/projects/tags/TagPicker";
import { PropertyButton } from "@/components/ui/picker/PropertyButton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { TaskTags as Registry } from "@/hooks/data/useTaskTags";
import { createTaskTag, type DbProjectTask } from "@/lib/planning/projects";
import { cn } from "@/lib/utils";

/**
 * The task's tags as removable chips, then a dashed round `+` opening the
 * Tags picker. Each chip's × is its own button, and the `+` is not the
 * picker's trigger but its anchor, so the app tooltip can name it. With no
 * tags and `labelled` (the pill row, where a lone `+` says nothing), the
 * opener is a muted "Add tag" button instead.
 */
export function TaskTags({
  task,
  registry,
  align = "start",
  labelled = false,
  onChange,
}: {
  task: Pick<DbProjectTask, "tag_ids">;
  registry: Pick<Registry, "tags" | "byId">;
  align?: "start" | "end";
  labelled?: boolean;
  onChange: (tagIds: number[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const plus = useRef<HTMLButtonElement>(null);
  // A press while open is outside the menu, which closes it before the click;
  // remembering the state at the press makes that click close, not reopen.
  const opening = useRef(true);
  const toggle = {
    onPointerDown: () => (opening.current = !open),
    onClick: (e: MouseEvent) => setOpen(e.detail === 0 ? !open : opening.current),
  };
  const chosen = task.tag_ids.flatMap((id) => registry.byId.get(id) ?? []);

  return (
    <>
      {chosen.map((tag) => (
        <TagChip
          key={tag.id}
          tag={tag}
          onRemove={() => onChange(task.tag_ids.filter((id) => id !== tag.id))}
        />
      ))}
      {labelled && chosen.length === 0 ? (
        <PropertyButton
          ref={plus}
          aria-expanded={open}
          data-state={open ? "open" : "closed"}
          {...toggle}
          icon={<Plus size={12} weight="bold" />}
          className="shrink-0 text-muted-foreground"
        >
          Add tag
        </PropertyButton>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              ref={plus}
              type="button"
              aria-label="Add tag"
              aria-expanded={open}
              {...toggle}
              className={cn(
                "flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full border border-dashed border-border text-muted-foreground outline-none transition-colors",
                "hover:border-muted-foreground hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-expanded:text-foreground",
              )}
            >
              <Plus size={10} weight="bold" />
            </button>
          </TooltipTrigger>
          <TooltipContent>Add tag</TooltipContent>
        </Tooltip>
      )}
      <TagPicker
        tags={registry.tags}
        value={task.tag_ids}
        onChange={onChange}
        onCreate={(name) => createTaskTag(name)}
        open={open}
        onOpenChange={setOpen}
        anchor={plus}
        align={align}
      />
    </>
  );
}
