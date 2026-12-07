import { useRef, useState } from "react";
import { CaretDown, SlidersHorizontal } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToolbarKey } from "../tasks/TaskToolbar";
import { DisplaySettings } from "./DisplaySettings";
import { PropertyPanel } from "./PropertyPanel";
import { SlidePanels } from "./SlidePanels";
import { DEFAULT_DISPLAY, type TasksDisplay } from "./settings";

/**
 * The Display pill and its popover: layout, grouping, sort, completed, and a
 * second panel for property visibility that slides in over the first. Closing
 * resets to the first panel with an empty search. `open` + `onOpenChange`
 * let a key open it from outside.
 */
export function DisplayMenu({
  display,
  onChange,
  defaults = DEFAULT_DISPLAY,
  showLayout = true,
  open: controlled,
  onOpenChange: onOpen,
  shortcut,
}: {
  display: TasksDisplay;
  defaults?: TasksDisplay;
  showLayout?: boolean;
  onChange: (next: TasksDisplay) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The list key that opens it, drawn on the pill in place of the caret. */
  shortcut?: string;
}) {
  const [own, setOwn] = useState(false);
  const open = controlled ?? own;
  const [panel, setPanel] = useState<"first" | "second">("first");
  const [query, setQuery] = useState("");
  // Opened by ⇧V on a list, it hands focus back to that list, not its pill.
  const before = useRef<HTMLElement | null>(null);
  const outside = useRef(false);

  const onOpenChange = (next: boolean) => {
    if (controlled === undefined) setOwn(next);
    onOpen?.(next);
    if (!next) {
      setPanel("first");
      setQuery("");
    }
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="shrink-0 gap-1.5 font-normal">
          <SlidersHorizontal size={13} className="text-muted-foreground" />
          Display
          {shortcut ? <ToolbarKey>{shortcut}</ToolbarKey> : <CaretDown size={10} weight="bold" className="text-muted-foreground" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-80 p-0"
        onOpenAutoFocus={() => {
          outside.current = false;
          const was = document.activeElement;
          before.current = was instanceof HTMLElement && was !== document.body ? was : null;
        }}
        onInteractOutside={() => {
          outside.current = true;
        }}
        onCloseAutoFocus={(e) => {
          const back = before.current;
          if (!outside.current && back?.isConnected) {
            e.preventDefault();
            back.focus({ preventScroll: true });
          }
        }}
        // A typed property search clears on Escape before the menu closes.
        onEscapeKeyDown={(e) => {
          if (panel === "second" && query) e.preventDefault();
        }}
      >
        <SlidePanels
          showing={panel}
          first={
            <DisplaySettings
              display={display}
              onChange={onChange}
              defaults={defaults}
              showLayout={showLayout}
              active={panel === "first"}
              onOpenProperties={() => setPanel("second")}
            />
          }
          second={
            <PropertyPanel
              display={display}
              onChange={onChange}
              query={query}
              onQuery={setQuery}
              active={panel === "second"}
              onBack={() => setPanel("first")}
              onClose={() => onOpenChange(false)}
            />
          }
        />
      </PopoverContent>
    </Popover>
  );
}
