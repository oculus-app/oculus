import { FileCode } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import type { LanguageMark } from "./marks";

/**
 * A language's mark, each path in its own colour (or the text colour), or
 * Phosphor's code file for one without. `languageIconElement` draws the same
 * outside React.
 */
export function LanguageIcon({ mark, className }: { mark: LanguageMark | null; className?: string }) {
  if (!mark) return <FileCode aria-hidden className={cn("shrink-0 text-muted-foreground", className)} />;
  return (
    <svg viewBox={`0 0 ${mark.size} ${mark.size}`} aria-hidden className={cn("shrink-0", className)}>
      {mark.paths.map((p, i) => (
        <path key={i} d={p.d} fill={p.fill ?? "currentColor"} />
      ))}
    </svg>
  );
}
