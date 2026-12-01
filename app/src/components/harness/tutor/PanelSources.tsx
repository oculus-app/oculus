import { Books } from "@phosphor-icons/react";
import { useChatSources } from "@/components/harness/composer/sources/useChatSources";
import { InfoGroup, InfoRow } from "@/components/harness/threadInfo/InfoRow";
import { openTarget } from "@/components/harness/threadInfo/openTarget";
import { StruckIcon, unresolvedClass } from "@/components/markdown/Unresolved";
import type { ResolvedSource } from "@/lib/db/sources";
import { fileTitle, folderTitle } from "@/lib/files/openFile";
import { fileReferenceAppearance } from "@/lib/files/referenceAppearance";
import { sourceChoice, sourceKey } from "@/lib/harness";

/**
 * The sources the session reads, as the composer's control saved them: the
 * Focus or Only list, each opening beside the chat, or one row for the whole
 * subject, which also stands in for a list with nothing usable. `code` is the
 * subject's short code, null in General.
 */
export function PanelSources({
  threadId,
  draftKey,
  subjectId,
  code,
  onOpened,
}: {
  threadId: number;
  draftKey: string;
  subjectId: number | null;
  code: string | null;
  onOpened?: () => void;
}) {
  const { sources, listed } = useChatSources(threadId, draftKey, subjectId);
  if (!sources) return null;
  const named = sources.setting !== "subject" && listed.some((s) => !s.missing);
  if (!named) {
    return (
      <InfoGroup
        heading="Sources"
        rows={["all"]}
        render={(key) => (
          <InfoRow
            key={key}
            icon={<Books size={15} className="text-muted-foreground" />}
            label={sourceChoice("subject", code).label}
          />
        )}
      />
    );
  }
  const row = (source: ResolvedSource) => {
    const folder = source.fileId == null;
    const { Icon, tone } = fileReferenceAppearance(source, source.path);
    // A missing file's kind is gone with its row, so its name stays as saved.
    const name = folder ? folderTitle(source.path) : source.missing ? source.filename : fileTitle(source);
    return (
      <InfoRow
        key={sourceKey(source)}
        icon={
          source.missing ? (
            <StruckIcon icon={Icon} />
          ) : (
            <Icon size={15} className={tone} weight={folder ? "fill" : "regular"} />
          )
        }
        label={source.missing ? <span className={unresolvedClass}>{name}</span> : name}
        trailing={source.missing ? "Missing" : undefined}
        title={source.missing ? undefined : source.path}
        onOpen={
          source.missing
            ? undefined
            : (newTab) => {
                openTarget({ kind: "library", path: source.path }, newTab);
                onOpened?.();
              }
        }
      />
    );
  };
  return <InfoGroup heading={`Sources · ${sourceChoice(sources.setting, code).label}`} rows={listed} render={row} />;
}
