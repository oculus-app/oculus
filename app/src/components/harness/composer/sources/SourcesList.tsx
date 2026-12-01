import { useRef } from "react";
import { Check, Plus } from "@phosphor-icons/react";
import { StruckIcon, Unresolved, unresolvedClass } from "@/components/markdown/Unresolved";
import { ChipRemove } from "@/components/ui/ChipRemove";
import { useScrollFade } from "@/hooks/ui/useScrollFade";
import type { ResolvedSource } from "@/lib/db";
import { fileReferenceAppearance } from "@/lib/files/referenceAppearance";
import { COURSE_DIR } from "@/lib/files/libraryLayout";
import { fileTitle, folderTitle } from "@/lib/files/openFile";
import { SOURCE_SETTINGS, sourceChoice, sourceKey, sourceNote, type ChatSources } from "@/lib/harness";
import { cn } from "@/lib/utils";
import { SOURCE_ICON } from "./sourceIcons";

/** The popover's first page: the three settings, then under Focus and Only the
 *  saved list, "Add file or folder" and what the agent is told. */
export function SourcesList({
  sources,
  listed,
  code,
  onChange,
  onAdd,
  focusAdd,
}: {
  /** Undefined while an open chat's are being read. */
  sources: ChatSources | undefined;
  listed: ResolvedSource[];
  /** The subject's short code; null in General. */
  code: string | null;
  onChange: (next: ChatSources) => void;
  onAdd: () => void;
  /** Take focus on "Add file or folder" as the page draws. */
  focusAdd: boolean;
}) {
  const setting = sources?.setting ?? "subject";
  const list = useRef<HTMLDivElement>(null);
  useScrollFade(list, "y", setting !== "subject" && listed.length > 0);
  const note = sources && sourceNote(sources, listed.filter((s) => !s.missing).length, code == null);

  return (
    <div className="flex flex-col">
      <div className="flex flex-col p-1">
        {SOURCE_SETTINGS.map((choice) => {
          const { label, line } = sourceChoice(choice, code);
          const ChoiceIcon = SOURCE_ICON[choice];
          const picked = choice === setting;
          return (
            <button
              key={choice}
              type="button"
              disabled={!sources}
              aria-pressed={picked}
              onClick={() => sources && onChange({ ...sources, setting: choice })}
              className="flex w-full cursor-default items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent disabled:opacity-60"
            >
              <ChoiceIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-xs text-foreground">{label}</span>
                <span className="text-[11px] leading-relaxed text-muted-foreground">{line}</span>
              </span>
              <Check className={cn("mt-0.5 size-3.5 shrink-0 text-muted-foreground", picked ? "opacity-100" : "opacity-0")} />
            </button>
          );
        })}
      </div>
      {sources && setting !== "subject" && (
        <>
          <div className="border-t border-border-subtle p-1">
            {listed.length > 0 && (
              <div ref={list} className="max-h-40 overflow-y-auto">
                {listed.map((source) => (
                  <SavedRow
                    key={sourceKey(source)}
                    source={source}
                    onRemove={() =>
                      onChange({ ...sources, items: sources.items.filter((i) => sourceKey(i) !== sourceKey(source)) })
                    }
                  />
                ))}
              </div>
            )}
            <button
              type="button"
              autoFocus={focusAdd}
              onClick={onAdd}
              className="flex w-full cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent"
            >
              <Plus className="size-3.5 shrink-0" aria-hidden />
              Add file or folder
            </button>
          </div>
          <p className="border-t border-border-subtle px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">{note}</p>
        </>
      )}
    </div>
  );
}

/** The folder a source sits in; none for what sits at the top, directly in
 *  the subject's folder or its `Course/`. */
function parentName(path: string): string {
  const parts = path.replace(/\/+$/, "").split("/");
  const parent = parts[parts.length - 2];
  return parts.length > 3 && parent !== COURSE_DIR ? folderTitle(parts.slice(0, -1).join("/") + "/") : "";
}

/** One saved source: its glyph and name, the folder it is in, and ×. A missing
 *  one is struck through and says so. */
function SavedRow({ source, onRemove }: { source: ResolvedSource; onRemove: () => void }) {
  const folder = source.fileId == null;
  const { Icon, tone } = fileReferenceAppearance(source, source.path);
  // A missing file's kind is gone with its row, so its name stays as saved.
  const name = folder ? folderTitle(source.path) : source.missing ? source.filename : fileTitle(source);
  const body = (
    <span className="flex min-w-0 flex-1 items-center gap-2" title={source.missing ? undefined : source.path}>
      {source.missing ? (
        <span className="flex size-3.5 shrink-0 items-center justify-center text-xs">
          <StruckIcon icon={Icon} />
        </span>
      ) : (
        <Icon className={cn("size-3.5 shrink-0", tone)} weight={folder ? "fill" : "regular"} aria-hidden />
      )}
      <span className={cn("min-w-0 truncate", source.missing ? unresolvedClass : "text-foreground")}>{name}</span>
      <span className="ml-auto max-w-24 shrink-0 truncate pl-1 text-[11px] text-muted-foreground">
        {source.missing ? "Missing" : parentName(source.path)}
      </span>
    </span>
  );
  return (
    <div className="flex items-center gap-1 rounded-md py-1 pr-1 pl-2 text-xs">
      {source.missing ? <Unresolved>{body}</Unresolved> : body}
      <ChipRemove label={`Remove ${name}`} onRemove={onRemove} />
    </div>
  );
}
