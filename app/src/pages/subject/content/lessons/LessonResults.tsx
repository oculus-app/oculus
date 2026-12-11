import { GraduationCap } from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";
import { SnippetText } from "@/pages/search/content/SnippetText";
import { filePagePath, recordFileAccess } from "@/lib/files/openFile";
import type { LessonResultRow } from "@/lib/ed/lessonSearch";

/** The route that opens a result's lesson, at its matching slide when it has one. */
export function resultPath({ match, slideKey }: LessonResultRow): string {
  const { file } = match.doc;
  const path = filePagePath(file.subject_id, file.relative_path);
  return slideKey ? `${path}&slide=${encodeURIComponent(slideKey)}` : path;
}

/** Matching lessons: the lesson, its matching slide and a plain-text passage
 *  with the words marked. Hovered or focused text stays dark, the rest dims
 *  (`styles/search.css`). */
export function LessonResults({ rows }: { rows: LessonResultRow[] }) {
  const navigate = useNavigate();
  return (
    <div className="sr-list flex flex-col gap-0.5">
      {rows.map((row) => {
        const { doc, slide } = row.match;
        const to = resultPath(row);
        return (
          <button
            key={doc.file.id}
            type="button"
            data-tab-href={to}
            onClick={() => {
              recordFileAccess(doc.file);
              navigate(to);
            }}
            className="sr-row flex min-h-[38px] w-full items-center gap-[11px] rounded-lg px-2.5 py-2 text-left outline-none"
          >
            <GraduationCap size={15} aria-hidden className="w-5 shrink-0 text-reference-lesson" />
            <span className="min-w-0 flex-1">
              <span className="sr-title block truncate text-[13px] text-foreground">{doc.title}</span>
              <span className="sr-sub mt-px block text-[11.5px] leading-snug text-ink-700">
                {slide && <span className="block truncate text-foreground/80">{slide.title}</span>}
                <SnippetText snippet={row.snippet} />
              </span>
            </span>
            {doc.module && <span className="sr-sub shrink-0 text-[11px] text-ink-700 hidden @[600px]:block">{doc.module}</span>}
          </button>
        );
      })}
    </div>
  );
}
