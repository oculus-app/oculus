import type { SearchType, TypeId } from "@/lib/search/typeList";
import { cn } from "@/lib/utils";

/** Each type's colour: the reference tones the chat and the files use. */
const TONES: Record<TypeId, string> = {
  assignment: "text-brand",
  announcement: "text-reference-discussion",
  quiz: "text-reference-lesson",
  page: "text-reference-page",
  note: "text-reference-page",
  upload: "text-ink-700",
  whiteboard: "text-reference-page",
  notebook: "text-reference-page",
  task: "text-reference-task",
};

export function TypeIcon({ type, size = 16, className }: { type: SearchType; size?: number; className?: string }) {
  const Glyph = type.kind.icon;
  return <Glyph size={size} className={cn(TONES[type.id], className)} />;
}
