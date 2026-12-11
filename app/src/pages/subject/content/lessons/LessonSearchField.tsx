import { MagnifyingGlass, X } from "@phosphor-icons/react";

/** The Lessons tab's search field, shaped as Ed Discussion's, with its count. */
export function LessonSearchField({ query, onChange, status }: {
  query: string;
  onChange: (query: string) => void;
  status: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 pb-4">
      <div className="flex h-10 min-w-48 flex-1 items-center gap-2.5 rounded-full border border-border-subtle bg-surface px-3.5 focus-within:border-brand/50 focus-within:ring-2 focus-within:ring-brand/10">
        <MagnifyingGlass size={17} className="shrink-0 text-muted-foreground" />
        <input
          type="search"
          aria-label="Search lessons and slides"
          placeholder="Search lessons and slides…"
          value={query}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !query) return;
            event.preventDefault();
            event.stopPropagation();
            onChange("");
          }}
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button type="button" aria-label="Clear search" onClick={() => onChange("")} className="rounded-full p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
            <X size={14} />
          </button>
        )}
      </div>
      <span role="status" className="shrink-0 text-xs text-muted-foreground tabular-nums">{status}</span>
    </div>
  );
}
