import type { Suggestion } from "@/lib/search/suggest";
import type { TypeId } from "@/lib/search/typeList";
import { typeOf } from "@/lib/search/typeList";
import { FileTypeView } from "./FileTypeView";
import { TaskTypeView } from "./TaskTypeView";

/** One type's list. Keyed by the type on the page, so a pill's choice never
 *  outlives the page it was made on. */
export function TypePage({
  id,
  query,
  onUse,
  onSuggestion,
}: {
  id: TypeId;
  query: string;
  onUse: (query: string) => void;
  onSuggestion: (s: Suggestion | null) => void;
}) {
  return id === "task" ? (
    <TaskTypeView query={query} onUse={onUse} onSuggestion={onSuggestion} />
  ) : (
    <FileTypeView type={typeOf(id)} query={query} onUse={onUse} onSuggestion={onSuggestion} />
  );
}
