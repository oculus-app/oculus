import { displayCode } from "@/lib/format/format";
import { useSubjectColor } from "@/stores/planning/subjectIconStore";

/** A subject's colour as a 7px dot before its code. */
export function SubjectDot({ code }: { code: string }) {
  const color = useSubjectColor(code);
  return <span aria-hidden className="size-[7px] shrink-0 rounded-full" style={{ background: color }} />;
}

/** A row's subject: the dot, the code, and what follows it ("Thu 22 Oct"). */
export function SubjectMeta({ code, detail }: { code: string; detail?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <SubjectDot code={code} />
      {displayCode(code)}
      {detail && ` · ${detail}`}
    </span>
  );
}
