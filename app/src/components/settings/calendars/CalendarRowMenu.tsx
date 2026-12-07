import { useState } from "react";
import { ArrowsClockwise, DotsThree, LinkSimple, Trash } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TagColorSwatches } from "@/components/projects/tags/TagColorSwatches";
import { calendarTagColor } from "@/lib/planning/calendar";
import type { DbExternalCalendar } from "@/lib/db";
import { ChangeLinkDialog } from "./ChangeLinkDialog";

/**
 * A calendar row's ⋯, drawn as a tag's is (`TagNavRow`): its name to rename
 * on Enter or blur, the tag palette for its colour, Refresh now when its
 * source can, and Remove, which needs no confirming since the source still
 * has the events.
 */
export function CalendarRowMenu({ calendar, onRename, onRecolor, onRefresh, onRemove }: {
  calendar: DbExternalCalendar;
  onRename: (name: string) => void;
  onRecolor: (color: string) => void;
  onRefresh?: () => void;
  onRemove?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(calendar.name);
  const [editingAddress, setEditingAddress] = useState(false);
  const rename = () => {
    const next = name.trim();
    if (next === "" || next === calendar.name) setName(calendar.name);
    else onRename(next);
  };
  return (
    <>
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setName(calendar.name);
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label={`${calendar.name} options`} className="text-muted-foreground">
          <DotsThree size={16} weight="bold" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60 p-3">
        <Input
          autoFocus
          value={name}
          aria-label="Calendar name"
          onChange={(e) => setName(e.target.value)}
          onBlur={rename}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              rename();
            }
          }}
          className="h-8 rounded-lg text-[13px]"
        />
        <TagColorSwatches
          value={calendarTagColor(calendar.color)}
          onChange={onRecolor}
          label="Calendar colour"
          className="mt-2.5 -ml-1 flex-wrap"
        />
          {(onRefresh || onRemove || calendar.source === "link") && (
            <div className="mt-2 -mb-1 flex flex-col">
              {calendar.source === "link" && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setOpen(false);
                    setEditingAddress(true);
                  }}
                  className="w-full justify-start"
                >
                  <LinkSimple size={13} />
                  Change address…
                </Button>
              )}
              {onRefresh && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setOpen(false);
                    onRefresh();
                  }}
                  className="w-full justify-start"
                >
                  <ArrowsClockwise size={13} />
                  Refresh now
                </Button>
              )}
              {onRemove && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setOpen(false);
                    onRemove();
                  }}
                  className="w-full justify-start text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash size={13} />
                  Remove
                </Button>
              )}
            </div>
          )}
      </PopoverContent>
    </Popover>
    {calendar.source === "link" && (
      <ChangeLinkDialog
        calendar={calendar}
        open={editingAddress}
        onOpenChange={setEditingAddress}
      />
    )}
    </>
  );
}
