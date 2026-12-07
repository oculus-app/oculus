import { useRef, type ReactNode } from "react";
import { KeyCap } from "@/components/ui/KeyCap";
import { useScrollFade } from "@/hooks/ui/useScrollFade";
import { cn } from "@/lib/utils";

/**
 * The row under a list page's header (Tasks, Projects, Calendar): `lead` (a
 * search, or the calendar's period) first, then the page's controls
 * (`children`: Filter, Display) at the row's end. When the pane cannot fit
 * both, the lead takes its own row and the controls sit under it in a strip
 * that scrolls sideways (`styles/toolbar.css`); `stack="wide"` stacks
 * earlier, for a wider set of controls. `end` (a New button) sits after the
 * strip, outside its scroll. `chips`, the applied filters, are a second row.
 */
export function PageToolbar({ lead, leadClassName, children, end, chips, label = "List controls", stack, dockTop }: {
  lead: ReactNode;
  leadClassName?: string;
  children: ReactNode;
  end?: ReactNode;
  chips?: ReactNode;
  /** The controls group's accessible name. */
  label?: string;
  stack?: "wide";
  /** Marks the toolbar's foot as the highest the Tasks chat dock goes. */
  dockTop?: boolean;
}) {
  const actions = useRef<HTMLDivElement>(null);
  useScrollFade(actions, "x");
  return (
    <div data-dock-top={dockTop || undefined} data-stack={stack} className="page-toolbar shrink-0 min-w-0">
      <div className="page-toolbar-layout">
        <div className={cn("page-toolbar-lead", leadClassName)}>{lead}</div>
        <div className="page-toolbar-row">
          <div ref={actions} role="group" aria-label={label} className="page-toolbar-actions">
            <div className="page-toolbar-controls">{children}</div>
          </div>
          {end && <div className="page-toolbar-end">{end}</div>}
        </div>
      </div>
      {chips}
    </div>
  );
}

/** A toolbar pill's key cap (Filter's `F`, Display's `⇧V`). It drops out of a
 *  narrow toolbar first, so the pills keep their words. */
export function ToolbarKey({ children }: { children: ReactNode }) {
  return <KeyCap className="ml-0.5 @max-[30rem]/page-toolbar:hidden">{children}</KeyCap>;
}
