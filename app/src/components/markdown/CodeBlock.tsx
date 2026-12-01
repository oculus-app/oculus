import { useEffect, useMemo, useRef, useState } from "react";
import { LanguageIcon } from "@/components/code/languages/LanguageIcon";
import { resolveLanguage } from "@/components/code/languages/languages";
import { cn, copyText } from "@/lib/utils";
import { HighlightedCode } from "./HighlightedCode";

/**
 * A fenced code block in a message: a header naming its language (mark,
 * name, "· guessed" for untagged code the guess names) with Copy, over the
 * coloured code (`HighlightedCode`). Drawn inside the renderer's `<pre>`, so
 * the header resets the block's monospace and whitespace.
 */
export function CodeBlock({ info, code, className }: { info: string; code: string; className?: string }) {
  const text = code.replace(/\n$/, "");
  const lang = useMemo(() => resolveLanguage(info, text), [info, text]);
  return (
    <span data-code-block="" className={cn("block overflow-hidden rounded-lg bg-surface-raised", className)}>
      <span
        data-code-header=""
        className="flex items-center gap-1.5 px-3 pt-2 font-sans text-[11px] leading-5 whitespace-normal text-muted-foreground"
      >
        <LanguageIcon mark={lang.mark} className="size-3.5" />
        <span className="text-foreground">{lang.label}</span>
        {lang.auto && <span>· guessed</span>}
        <CopyCode text={text} />
      </span>
      <code className="block overflow-x-auto px-3 pt-1.5 pb-3 font-mono text-[13px] text-foreground">
        <HighlightedCode info={info} code={code} />
      </code>
    </span>
  );
}

function CopyCode({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      onClick={() => {
        void copyText(text).then((ok) => {
          if (!ok) return;
          setDone(true);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setDone(false), 1200);
        });
      }}
      className="ml-auto cursor-pointer rounded-full px-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
    >
      {done ? "Copied" : "Copy"}
    </button>
  );
}
