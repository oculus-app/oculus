import { useState } from "react";
import { DotsThree, LinkBreak } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/**
 * A source group's ⋯ menu (Mac Calendar's Disconnect). Explains that macOS
 * access remains granted and where to revoke it in System Settings.
 */
export function CalendarGroupMenu({
  label,
  disconnectNote,
  onDisconnect,
}: {
  label: string;
  disconnectNote?: string;
  onDisconnect: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`${label} options`}
          className="text-muted-foreground"
        >
          <DotsThree size={16} weight="bold" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-3" onOpenAutoFocus={(e) => e.preventDefault()}>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setOpen(false);
            onDisconnect();
          }}
          className="w-full justify-start text-destructive hover:bg-destructive/10 hover:text-destructive"
        >
          <LinkBreak size={13} />
          Disconnect
        </Button>
        {disconnectNote && (
          <p className="mt-2 px-1 text-[11px] leading-relaxed text-muted-foreground">
            {disconnectNote}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
