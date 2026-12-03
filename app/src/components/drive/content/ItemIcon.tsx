import { BookOpen, FolderSimple, LockSimple, MonitorPlay } from "@phosphor-icons/react";
import { SubjectIcon } from "@/components/subjects/SubjectIcon";
import { categoryIconFor, fileIconFor } from "@/lib/files/fileTypes";
import { kindOf } from "@/lib/drive/filters";
import { fileKindOf } from "@/lib/files/kinds";
import type { DriveItem } from "@/lib/drive/items";
import { cn } from "@/lib/utils";

export function kindTone(item: DriveItem): string {
  if (item.type === "recording") return "text-reference-lecture";
  if (item.type === "folder") return "text-muted-foreground";
  return fileKindTone(item.entry.name, item.row?.category);
}

/** A file's glyph colour: its kind's (`lib/files/kinds/table.ts`), or the
 *  document blue for a synced Canvas page, which is markdown on disk drawn
 *  with its category's glyph. */
export function fileKindTone(name: string, category?: string | null): string {
  const kind = fileKindOf(name);
  return kindOf(name, category) === kind.drive ? kind.tone : "text-reference-document";
}

/** True for a folder at the edge of the synced files: one the student can't
 *  add to, inside one they can (where it is the odd one out). The folder of
 *  subjects is a place to go through, and carries no lock. */
export function isLockedFolder(item: DriveItem, parentWritable: boolean): boolean {
  return item.type === "folder" && !item.subjects && parentWritable && !item.entry.writable;
}

/** An entry's glyph: the rail's book for the folder of subjects, a subject's
 *  own icon, a lock on a `locked` folder, a recording's screen, a file's
 *  kind. */
export function ItemIcon({ item, size = 15, locked = false, className }: {
  item: DriveItem;
  size?: number;
  locked?: boolean;
  className?: string;
}) {
  const tone = cn("shrink-0", kindTone(item), className);
  if (item.type === "folder") {
    if (item.subjects) return <BookOpen size={size} className={tone} aria-hidden />;
    if (item.subject) return <SubjectIcon code={item.subject.code} size={size} className={className} />;
    const Icon = locked ? LockSimple : FolderSimple;
    return <Icon size={size} weight={locked ? "regular" : "fill"} className={tone} aria-hidden />;
  }
  if (item.type === "recording") return <MonitorPlay size={size} className={tone} aria-hidden />;
  const Icon = item.row ? categoryIconFor(item.row) : fileIconFor(item.entry.name);
  return <Icon size={size} weight={fileKindOf(item.entry.name).id === "pdf" ? "fill" : "regular"} className={tone} aria-hidden />;
}
