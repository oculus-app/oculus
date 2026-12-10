import type { Snippet } from "@/lib/search/snippet";

/** A snippet as one line of plain text, its matched words in the hit colour. */
export function SnippetText({ snippet }: { snippet: Snippet }) {
  const { text, ranges } = snippet;
  const parts: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const r of ranges) {
    if (r.start > at) parts.push({ text: text.slice(at, r.start), hit: false });
    parts.push({ text: text.slice(r.start, r.end), hit: true });
    at = r.end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), hit: false });
  return (
    <span className="block truncate">
      {parts.map((p, i) => (
        <span key={i} className={p.hit ? "font-semibold text-tag-indigo-text" : undefined}>
          {p.text}
        </span>
      ))}
    </span>
  );
}
