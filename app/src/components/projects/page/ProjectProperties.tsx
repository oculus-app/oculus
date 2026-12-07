import { User } from "@phosphor-icons/react";
import { SubjectIcon } from "@/components/subjects/SubjectIcon";
import { PropertyButton } from "@/components/ui/picker/PropertyButton";
import { useSubjects } from "@/hooks/data/useSubjects";
import { displayCode, displayName } from "@/lib/format/format";
import type { DbProject, UpdateProjectInput } from "@/lib/planning/projects";
import { SubjectPicker } from "../fields/SubjectPicker";
import { TagEditor } from "../fields/TagEditor";
import type { ProjectStatus } from "../lists/projectGroups";
import { useProjectActions } from "../lists/useProjectActions";
import { ProgressMeter } from "../tasks/TaskMarks";
import { EventLink } from "./EventLink";
import { ProjectDateButton } from "./ProjectDateButton";
import { ProjectStatusPicker } from "./ProjectStatusPicker";

/**
 * The project's properties as property buttons, each opening its picker:
 * Status, Subject, Due, Start and Tags, with progress between. Status
 * archives through the same actions as the project's `···` menu.
 */
export function ProjectProperties({ project, status, progress, onPatch }: {
  project: DbProject;
  /** Derived by `projectStatus`; Complete and Archived quiet the dates. */
  status: ProjectStatus;
  progress: { done: number; total: number };
  onPatch: (patch: UpdateProjectInput) => void;
}) {
  const { subjects } = useSubjects();
  const actions = useProjectActions();
  const code = project.subject_id != null ? project.subject_code : null;
  const subject = subjects.find((s) => s.id === project.subject_id);
  const quiet = status !== "active";
  return (
    <div className="mt-4 space-y-3" aria-label="Project properties">
      <div className="-mx-1.5 flex flex-wrap items-center gap-x-1 gap-y-0.5">
        <ProjectStatusPicker project={project} shown={status}
          onChange={(next) => (next === "archived" ? actions.onArchive(project) : actions.onUnarchive(project))} />
        <SubjectPicker subjects={subjects} value={project.subject_id} onPick={(subjectId) => onPatch({ subjectId })}>
          <PropertyButton title={subject ? displayName(subject.name, subject.code) : "Subject"}
            aria-label={`Subject: ${code ? displayCode(code) : "Personal"}`}
            icon={code ? <SubjectIcon code={code} size={14} /> : <User size={14} className="text-muted-foreground" />}>
            {code ? displayCode(code) : "Personal"}
          </PropertyButton>
        </SubjectPicker>
        <ProjectDateButton project={project} kind="due" quiet={quiet} onCommit={(dueAt) => onPatch({ dueAt })} />
        <ProjectDateButton project={project} kind="start" quiet={quiet} onCommit={(startsAt) => onPatch({ startsAt })} />
        {progress.total > 0 && <span className="flex h-7 items-center px-1.5" aria-label={`${progress.done} of ${progress.total} tasks complete`}>
          <ProgressMeter done={progress.done} total={progress.total} />
        </span>}
        <TagEditor tags={project.tags} onChange={(tags) => onPatch({ tags })} />
      </div>
      <EventLink project={project} onPick={(eventId) => onPatch({ eventId })} />
    </div>
  );
}
