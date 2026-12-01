import { HighlightedCode } from "@/components/markdown/HighlightedCode";

/** Code the student typed, as they typed it, coloured by its language. */
export function TypedCode({ language, code }: { language: string; code: string }) {
  return (
    <pre className="max-w-full overflow-x-auto rounded-lg border border-border-subtle bg-card px-3 py-2 text-left font-mono text-[12px] leading-relaxed whitespace-pre text-foreground">
      <code>
        <HighlightedCode info={language || "text"} code={code} />
      </code>
    </pre>
  );
}
