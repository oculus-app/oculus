import { PropertyButton } from "@/components/ui/picker/PropertyButton";
import { PropertyMenu } from "@/components/ui/picker/PropertyMenu";
import type { PickerItem } from "@/components/ui/picker/usePickerList";
import type { DbProject } from "@/lib/planning/projects";
import { ProjectStatusGlyph } from "../lists/ProjectCells";
import { STATUS_LABELS, type ProjectStatus } from "../lists/projectGroups";

/** What a project stores: Complete is only ever derived. */
export type StoredProjectStatus = "active" | "archived";

/**
 * The two statuses a project can be set to. A Complete project is stored as
 * Active, so that row takes Complete's glyph and says why.
 */
export function projectStatusItems(complete: boolean): PickerItem[] {
  return [
    {
      id: "active",
      label: STATUS_LABELS.active,
      icon: <ProjectStatusGlyph status={complete ? "complete" : "active"} />,
      hint: complete ? "Every task is done" : undefined,
    },
    { id: "archived", label: STATUS_LABELS.archived, icon: <ProjectStatusGlyph status="archived" /> },
  ];
}

/**
 * A project's Status button and picker. The button shows `shown`, the derived
 * status (`projectStatus`: Active, Complete or Archived); the picker sets the
 * stored one, and `onChange` fires only for a change.
 */
export function ProjectStatusPicker({ project, shown, onChange }: {
  project: DbProject;
  shown: ProjectStatus;
  onChange: (status: StoredProjectStatus) => void;
}) {
  return (
    <PropertyMenu
      trigger={
        <PropertyButton icon={<ProjectStatusGlyph status={shown} />} title="Status" aria-label={`Status: ${STATUS_LABELS[shown]}`}>
          {STATUS_LABELS[shown]}
        </PropertyButton>
      }
      placeholder="Change status…"
      label="Status"
      numbered
      items={projectStatusItems(shown === "complete")}
      value={project.status === "archived" ? "archived" : "active"}
      onPick={(id) => onChange(id as StoredProjectStatus)}
    />
  );
}
