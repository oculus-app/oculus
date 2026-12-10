import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { BookOpen, CalendarBlank, CheckCircle } from "@phosphor-icons/react";
import { DidYouMean } from "@/components/ui/search/DidYouMean";
import { useNameSuggestion } from "@/hooks/find/useNameSuggestion";
import type { Suggestion } from "@/lib/search/suggest";
import { fileItem } from "@/lib/search/items";
import { fmtDay } from "@/lib/format/format";
import {
  compareDue,
  DOC_STATUSES,
  docChip,
  docStatus,
  DUE_BUCKETS,
  dueBucket,
  hasChoices,
  narrow,
  NO_CHOICES,
  type Narrowable,
  type TypeChoices,
} from "@/lib/search/typeFilters";
import { hasDueHeaders, type SearchType } from "@/lib/search/typeList";
import { NavStop, NavRow } from "../NavRow";
import { useOpenItem } from "../useOpenItem";
import { ChoicePill, countedOptions, EmptyBlock, ErrorBlock, RowMeta, SkeletonRows, subjectOptions, Toolbar } from "./Parts";
import { TypeIcon } from "./TypeIcon";
import { loadFileRows, type FileRow } from "./loadRows";
import { useLoad } from "./useLoad";

/** Rows drawn at once; typing or a pill narrows the rest into view. */
const DRAW_LIMIT = 300;

interface Item extends Narrowable {
  row: FileRow;
}

/** A type held as files (assignments, announcements, quizzes, pages, notes,
 *  uploads, whiteboards, notebooks): every one of its files by name, with
 *  Subject, and for assignments and quizzes Due and Status, read from the
 *  Markdown header. */
export function FileTypeView({
  type,
  query,
  onUse,
  onSuggestion,
}: {
  type: SearchType;
  query: string;
  onUse: (query: string) => void;
  onSuggestion: (s: Suggestion | null) => void;
}) {
  const { item: open } = useOpenItem();
  const { setStop } = useContext(NavStop);
  const { state, retry } = useLoad(() => loadFileRows(type), type.id);
  const [choices, setChoices] = useState<TypeChoices>(NO_CHOICES);
  const dated = hasDueHeaders(type.id);
  const plural = type.kind.plural;

  const now = useMemo(() => Date.now(), [state]);
  const items = useMemo<Item[]>(() => {
    if (state.status !== "ready") return [];
    const all = state.data.rows.map((row) => ({
      row,
      title: row.title,
      code: row.code,
      due: row.doc?.due ?? null,
      status: row.doc ? docStatus(row.doc, now) : "",
    }));
    return dated ? all.sort((a, b) => compareDue(a.due, b.due, now)) : all;
  }, [state, dated, now]);
  const shown = useMemo(() => narrow(items, query, choices, now), [items, query, choices, now]);
  useEffect(() => setStop(0), [query, choices, setStop]);
  // A name search that finds nothing offers the words the titles do hold.
  const names = useMemo(() => items.map((i) => `${i.title} ${i.code}`), [items]);
  const hasResultsFor = useCallback((q: string) => narrow(items, q, choices, now).length > 0, [items, choices, now]);
  const suggestion = useNameSuggestion(items.length > 0 && shown.length === 0 ? query.trim() : "", names, hasResultsFor, onSuggestion);

  if (state.status === "loading") return <SkeletonRows label={`Reading ${plural}`} />;
  if (state.status === "error") {
    return <ErrorBlock title={`Could not read ${plural}.`} message={state.message} onRetry={retry} />;
  }

  const set = (key: keyof TypeChoices) => (next: Set<string>) => setChoices((c) => ({ ...c, [key]: next }));
  const filtered = hasChoices(choices);
  const { unreadable } = state.data;

  return (
    <>
      {items.length > 0 && (
        <Toolbar
          count={
            <>
              {shown.length === items.length ? shown.length : `${shown.length} of ${items.length}`}
              {dated && " · due soonest first"}
            </>
          }
        >
          <ChoicePill
            name="Subject"
            noun="subjects"
            icon={<BookOpen size={12} />}
            options={subjectOptions(items.map((i) => i.code))}
            chosen={choices.subjects}
            onChange={set("subjects")}
          />
          {dated && (
            <>
              <ChoicePill
                name="Due"
                noun="dates"
                icon={<CalendarBlank size={12} />}
                options={countedOptions(DUE_BUCKETS, items.map((i) => dueBucket(i.due, now)))}
                chosen={choices.due}
                onChange={set("due")}
              />
              <ChoicePill
                name="Status"
                noun="statuses"
                icon={<CheckCircle size={12} />}
                options={countedOptions(DOC_STATUSES, items.map((i) => i.status))}
                chosen={choices.status}
                onChange={set("status")}
              />
            </>
          )}
        </Toolbar>
      )}

      {unreadable > 0 && (
        <ErrorBlock
          title={`${unreadable} ${unreadable === 1 ? type.kind.label.toLowerCase() : plural} could not be read and ${unreadable === 1 ? "is" : "are"} left out.`}
          message="Their Markdown is missing from the library."
          onRetry={retry}
        />
      )}

      {items.length === 0 ? (
        unreadable === 0 && <EmptyBlock title={type.empty.title} hint={type.empty.hint} />
      ) : shown.length === 0 ? (
        <>
          {suggestion && (
            <div className="mt-2">
              <DidYouMean suggestion={suggestion} onUse={onUse} hint="tab" />
            </div>
          )}
          <EmptyBlock
            title={`No ${plural} match.`}
            hint={filtered ? "Filters are narrowing this." : `Nothing is called “${query.trim()}”.`}
            action={filtered ? { label: "Clear filters", run: () => setChoices(NO_CHOICES) } : undefined}
          />
        </>
      ) : (
        <div className="mt-2" role="group" aria-label={type.kind.label}>
          {shown.slice(0, DRAW_LIMIT).map(({ row }, i) => {
            const doc = row.doc;
            return (
              <NavRow
                key={row.file.id}
                index={i}
                href={undefined}
                lead={<TypeIcon type={type} />}
                title={row.title}
                sub={doc?.points && Number(doc.points) > 0 ? `${doc.points} ${doc.points === "1" ? "point" : "points"}` : undefined}
                meta={
                  <RowMeta
                    chip={doc ? docChip(doc, now) : null}
                    code={row.code}
                    text={doc ? (doc.due ? `Due ${fmtDay(doc.due)}` : "No date") : undefined}
                  />
                }
                onOpen={(newTab) => open(fileItem(row.file), newTab)}
              />
            );
          })}
          {shown.length > DRAW_LIMIT && (
            <p className="px-2.5 py-3 text-center text-[11.5px] text-ink-700">
              Showing the first {DRAW_LIMIT} of {shown.length}. Type to narrow.
            </p>
          )}
        </div>
      )}
    </>
  );
}
