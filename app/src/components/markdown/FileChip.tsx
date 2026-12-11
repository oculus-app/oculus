import { useCallback, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { fileReferenceAppearance } from "@/lib/files/referenceAppearance";
import { fileTitle, folderTitle, pathFile } from "@/lib/files/openFile";
import { citationText, parsedSourceOf, type Citation } from "@/lib/citations";
import { fmtClockSecs } from "@/lib/lectures/media";
import { useCitedPage } from "@/hooks/agents/useCitation";
import { cn } from "@/lib/utils";
import { ReferencePreview, referenceClass, referenceRestClass } from "./ReferencePreview";
import { StruckIcon, Unresolved, unresolvedClass } from "./Unresolved";
import { fileReferenceDetails } from "./referenceDetails";
import { SaveToDriveAction } from "@/components/harness/save/SaveToDriveAction";
import { inAgentsDir } from "@/lib/files/statePaths";
import { LeavesOculus } from "@/components/files/LeavesOculus";
import { recordingOf } from "@/lib/files/libraryLayout";
import { lectureShortLabel } from "@/lib/lectures/format";
import { useRecording } from "./course/useRecording";

/** The chip's location suffix: a page, a line range, or a lecture time. */
export function locationLabel(cite: Citation | undefined, page: number | null): string {
  const p = page ?? cite?.page;
  if (p) return ` · p. ${p}`;
  if (cite?.line) {
    const { from, to } = cite.line;
    return ` · L${from}${to !== from ? `–${to}` : ""}`;
  }
  if (cite?.at != null && Number.isFinite(cite.at) && cite.at >= 0) {
    return ` · ${fmtClockSecs(cite.at)}`;
  }
  return "";
}

/**
 * A library path drawn as a file mention (glyph + display name), shared by the
 * composer, the question bubble and agent prose. Label and glyph derive from
 * the path; hover metadata loads on demand. `display: inline` so padding cannot push
 * lines apart; a span, not a button, because it can sit inside `InlineMd`'s
 * seeking `<button>`.
 */
export function FileChip({
  path,
  cite,
  onClick,
  className,
  children,
  unresolved,
}: {
  /** The library path, `courses/<CODE>/…` — what the message says. */
  path: string;
  /** Where in the file an agent's citation points; adds ` · p. 12`,
   *  ` · L97–120` or ` · 24:05` to the label, and copies as the whole citation. */
  cite?: Citation;
  /** Omitted in the composer, where a click belongs to the caret. `newTab` is
   *  ⌘-click, carried by hand since a path is not a `data-tab-href` route. */
  onClick?: (newTab: boolean) => void;
  className?: string;
  children?: ReactNode;
  /** The file is gone from the library: muted and struck, opening nothing,
   *  "This context is no longer available." on hover. */
  unresolved?: boolean;
}) {
  // A parse artifact is named for the PDF or Office file the student knows,
  // and its line becomes that file's page once `.pages.json` is read.
  const source = parsedSourceOf(path) ?? path;
  const file = pathFile(source);
  const { Icon, tone, kind } = fileReferenceAppearance(file, path);
  const page = useCitedPage(cite);
  const full = cite ? citationText(cite) : path;
  // A recording folder is named by its lecture ("Lecture 15") once the row
  // is read, its folder's name until then.
  const folder = recordingOf(path);
  const lecture = useRecording(folder === path ? folder : null);
  const title = lecture ? lecture.title : path.endsWith("/") ? folderTitle(path) : fileTitle(file);
  const label = children ?? (lecture ? lectureShortLabel(lecture.title) : title);
  const loc = !children ? locationLabel(cite, page) : "";
  const load = useCallback(() => fileReferenceDetails(path), [path]);
  const icon = <Icon size="1.15em" aria-hidden className={cn("mr-[0.35em] inline align-[-0.18em]", tone)} />;
  if (unresolved) {
    return (
      <Unresolved>
        <span
          contentEditable={onClick ? undefined : false}
          data-path={full}
          className={cn("mx-px inline box-decoration-clone", unresolvedClass, className)}
        >
          <StruckIcon icon={Icon} />
          {label}
        </span>
      </Unresolved>
    );
  }
  return (
    <ReferencePreview
      icon={icon}
      title={title}
      kind={kind}
      detail={full}
      load={load}
      // In a chat, a file the agent made can be kept from its preview.
      action={onClick && inAgentsDir(path) ? <SaveToDriveAction path={path} look="caption" /> : undefined}
    >
      <span
        // In the composer: atomic to the caret, and `data-path` is read back
        // into the message. Elsewhere it is what a copy writes.
        contentEditable={onClick ? undefined : false}
        data-path={full}
        {...(onClick
          ? {
              role: "link",
              tabIndex: 0,
              // Don't also trigger an enclosing control (a seeking line).
              onClick: (e: MouseEvent) => {
                e.stopPropagation();
                if (window.getSelection()?.isCollapsed === false) return;
                onClick(e.metaKey || e.ctrlKey);
              },
              onAuxClick: (e: MouseEvent) => {
                if (e.button !== 1) return;
                e.preventDefault();
                e.stopPropagation();
                onClick(true);
              },
              onKeyDown: (e: KeyboardEvent) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                e.stopPropagation();
                onClick(e.metaKey || e.ctrlKey);
              },
            }
          : {})}
        className={cn(
          "mx-px inline box-decoration-clone",
          typeof label === "string" && label.length <= 40 && "whitespace-nowrap",
          onClick ? cn(referenceClass, "cursor-pointer") : referenceRestClass,
          className,
        )}
      >
        {icon}
        {label}
        {loc && <span className="tabular-nums">{loc}</span>}
        {/* A chip that opens a file with no viewer: ↗ after its name. */}
        {onClick && <LeavesOculus name={source} className="ml-[0.3em] align-[-0.1em]" />}
      </span>
    </ReferencePreview>
  );
}
