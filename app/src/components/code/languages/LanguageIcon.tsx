import { FileCode } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import type { LanguageMark } from "./marks";

/** A language's coloured mark, or Phosphor's code file for one without. */
export function LanguageIcon({ mark, className }: { mark: LanguageMark | null; className?: string }) {
  if (!mark) return <FileCode aria-hidden className={cn("shrink-0 text-muted-foreground", className)} />;
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      className={cn("shrink-0", className)}
      fill={mark.hex ?? "currentColor"}
    >
      <path d={mark.path} />
    </svg>
  );
}
