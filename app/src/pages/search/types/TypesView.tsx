import { useCallback, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { DidYouMean } from "@/components/ui/search/DidYouMean";
import { useNameSuggestion } from "@/hooks/find/useNameSuggestion";
import type { Suggestion } from "@/lib/search/suggest";
import { loadTypeCounts } from "@/lib/search/typeCounts";
import { matchTypes, SEARCH_TYPES, TYPE_GROUPS, typeHref } from "@/lib/search/typeList";
import { useTabStore } from "@/stores/shell/tabStore";
import { GroupTitle, NavRow } from "../NavRow";
import { EmptyBlock } from "./Parts";
import { TypeIcon } from "./TypeIcon";
import { useLoad } from "./useLoad";

/** The Types page: nine kinds of thing as rows in two groups, each with how
 *  many the library holds. Typing narrows them by name and description. */
export function TypesView({
  query,
  onUse,
  onSuggestion,
}: {
  query: string;
  onUse: (query: string) => void;
  onSuggestion: (s: Suggestion | null) => void;
}) {
  const navigate = useNavigate();
  const addTab = useTabStore((s) => s.addTab);
  const { state } = useLoad(loadTypeCounts, "counts");
  const shown = matchTypes(query);
  const names = useMemo(() => SEARCH_TYPES.map((t) => `${t.kind.label} ${t.kind.plural} ${t.description}`), []);
  const hasResultsFor = useCallback((q: string) => matchTypes(q).length > 0, []);
  const suggestion = useNameSuggestion(shown.length === 0 ? query.trim() : "", names, hasResultsFor, onSuggestion);

  if (shown.length === 0) {
    return (
      <>
        {suggestion && (
          <div className="mt-2">
            <DidYouMean suggestion={suggestion} onUse={onUse} hint="tab" />
          </div>
        )}
        <EmptyBlock
          title={`No type matches “${query.trim()}”.`}
          hint="Types are matched by name and by what they hold."
        />
      </>
    );
  }

  let index = 0;
  return (
    <div className="grid grid-cols-2 items-start gap-x-[22px] @max-[600px]/pane:grid-cols-1">
      {TYPE_GROUPS.map((group) => {
        const rows = shown.filter((t) => t.group === group.id);
        if (rows.length === 0) return null;
        return (
          <section key={group.id} aria-labelledby={`search-types-${group.id}`} className="@max-[600px]/pane:mt-3 @max-[600px]/pane:first:mt-0">
            <GroupTitle id={`search-types-${group.id}`}>{group.title}</GroupTitle>
            {rows.map((t) => {
              const href = typeHref(t.id);
              const count = state.status === "ready" ? state.data[t.id] : state.status === "error" ? "–" : "";
              return (
                <NavRow
                  key={t.id}
                  index={index++}
                  href={href}
                  lead={<TypeIcon type={t} />}
                  title={t.kind.label}
                  sub={t.description}
                  meta={
                    <span className={count === 0 || count === "–" ? "text-muted-foreground" : undefined}>{count}</span>
                  }
                  onOpen={(newTab) => (newTab ? addTab(href) : navigate(href))}
                />
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
