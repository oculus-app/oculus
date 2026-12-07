import { useRef, type ReactNode } from "react";
import { KeyCap } from "@/components/ui/KeyCap";
import { useScrollFade } from "@/hooks/ui/useScrollFade";
import { TaskSearch } from "./TaskSearch";

/** Search first, then the list's controls (Filter, Display) at the end;
 *  search stays above them when this pane cannot fit both. `end` (a New
 *  button) sits after the strip, outside its sideways scroll, so it never
 *  scrolls out of reach. `chips`, the applied filters, are a second row.
 *  Its foot is the highest the Tasks chat dock's panel goes (`data-dock-top`). */
export function TaskToolbar({ value, onChange, placeholder, children, end, chips }: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  children: ReactNode;
  end?: ReactNode;
  chips?: ReactNode;
}) {
  const actions = useRef<HTMLDivElement>(null);
  useScrollFade(actions, "x");
  return (
    <div data-dock-top className="task-toolbar shrink-0 min-w-0">
      <div className="task-toolbar-layout">
        <div className="task-toolbar-search">
          <TaskSearch value={value} onChange={onChange} placeholder={placeholder} />
        </div>
        <div className="task-toolbar-row">
          <div ref={actions} role="group" aria-label="List controls" className="task-toolbar-actions">
            <div className="task-toolbar-controls">{children}</div>
          </div>
          {end && <div className="task-toolbar-end">{end}</div>}
        </div>
      </div>
      {chips}
    </div>
  );
}

/** A toolbar pill's key cap (Filter's `F`, Display's `⇧V`). It drops out of a
 *  narrow toolbar first, so the pills keep their words. */
export function ToolbarKey({ children }: { children: ReactNode }) {
  return <KeyCap className="ml-0.5 @max-[30rem]/task-toolbar:hidden">{children}</KeyCap>;
}
