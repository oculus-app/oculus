import type { ReactNode } from "react";
import { PageToolbar } from "@/components/ui/layout/PageToolbar";
import { TaskSearch } from "./TaskSearch";

/** A task or project list's `PageToolbar`: search first (12–18rem beside the
 *  controls, full width above them when stacked), then Filter and Display.
 *  Its foot is the highest the Tasks chat dock's panel goes (`data-dock-top`). */
export function TaskToolbar({ value, onChange, placeholder, children, end, chips }: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  children: ReactNode;
  end?: ReactNode;
  chips?: ReactNode;
}) {
  return (
    <PageToolbar
      dockTop
      lead={<TaskSearch value={value} onChange={onChange} placeholder={placeholder} />}
      leadClassName="min-w-48 max-w-72 @max-[52rem]/page-toolbar:min-w-0 @max-[52rem]/page-toolbar:max-w-none"
      end={end}
      chips={chips}
    >
      {children}
    </PageToolbar>
  );
}
