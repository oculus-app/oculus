import { splitAttachments } from "@/lib/harness/attachments";
import { codeSegments } from "@/lib/harness/codeDraft";
import { writtenSections } from "@/lib/harness/tutorAnswers";
import { TypedCode } from "./TypedCode";

/** A written answer as the student typed it: each part under its name, text
 *  with its line breaks, code as code. Its pictures are only counted: the sent
 *  message above shows them. */
export function WrittenAnswer({ body }: { body: string }) {
  const { text, paths } = splitAttachments(body);
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      {writtenSections(text).map((section, i) => (
        <div key={i} className="flex min-w-0 flex-col gap-1">
          {section.part && <span className="text-[11px] font-semibold text-muted-foreground">Part ({section.part})</span>}
          {section.body ? (
            codeSegments(section.body).map((s, j) =>
              s.kind === "code" ? (
                <TypedCode key={j} language={s.language} code={s.code} />
              ) : (
                <div key={j} data-selectable className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-foreground">
                  {s.text}
                </div>
              ),
            )
          ) : (
            <span className="text-[13px] text-muted-foreground">Left blank</span>
          )}
        </div>
      ))}
      {paths.length > 0 && (
        <span className="text-[11px] text-muted-foreground">
          {paths.length === 1 ? "With a picture" : `With ${paths.length} pictures`}
        </span>
      )}
    </div>
  );
}
