import { useState } from "react";
import { Plus, User } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { PropertyButton } from "@/components/ui/picker/PropertyButton";
import { SubjectIcon } from "@/components/subjects/SubjectIcon";
import { displayCode, displayName } from "@/lib/format/format";
import type { Subject } from "@/lib/db";
import { SubjectPicker } from "../fields/SubjectPicker";

/**
 * Start a project in any group — the only way to a subject's first project,
 * since the index draws a group only once it has one. Its In row opens the
 * Subject picker the project page uses.
 */
export function NewProjectButton({
  subjects,
  onCreate,
}: {
  subjects: Subject[];
  /** `null` is the Personal group. */
  onCreate: (subjectId: number | null, name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [subjectId, setSubjectId] = useState<number | null>(null);
  const subject = subjects.find((s) => s.id === subjectId);

  const commit = () => {
    const title = name.trim();
    if (!title) return;
    onCreate(subjectId, title);
    setName("");
    setOpen(false);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // Keep the group across openings, not the half-typed name.
        if (!next) setName("");
      }}
    >
      <PopoverTrigger asChild>
        <Button size="sm" className="shrink-0">
          <Plus size={13} weight="bold" />
          New project
        </Button>
      </PopoverTrigger>

      <PopoverContent align="end" className="w-72 p-3">
        <Input
          autoFocus
          value={name}
          placeholder="Project name"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
          }}
          className="h-8 rounded-lg text-[13px]"
        />

        <div className="mt-2 flex items-center gap-2">
          <span className="w-5 shrink-0 text-[12px] text-muted-foreground">In</span>
          <SubjectPicker subjects={subjects} value={subjectId} onPick={setSubjectId}>
            <PropertyButton
              title={subject ? displayName(subject.name, subject.code) : "Not scoped to a subject"}
              aria-label={`In: ${subject ? displayCode(subject.code) : "Personal"}`}
              icon={subject ? <SubjectIcon code={subject.code} size={14} /> : <User size={14} className="text-muted-foreground" />}
            >
              {subject ? displayCode(subject.code) : "Personal"}
            </PropertyButton>
          </SubjectPicker>
        </div>

        <Button
          size="sm"
          disabled={!name.trim()}
          onClick={commit}
          className="mt-3 w-full"
        >
          Create
        </Button>
      </PopoverContent>
    </Popover>
  );
}
