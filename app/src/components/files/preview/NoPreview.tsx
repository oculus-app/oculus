import { useState } from "react";
import { Check, Copy, File, FolderOpen } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { REVEAL_LABEL, revealPreview, type PreviewSource } from "@/lib/files/preview";
import { copyText } from "@/lib/utils";

/** A file the app has no viewer for: said plainly, with the file manager and
 *  the path as the only ways on. It never opens another app by itself. */
export function NoPreview({ name, source }: { name: string; source: PreviewSource }) {
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const dot = name.lastIndexOf(".");
  const type = dot > 0 ? `.${name.slice(dot + 1)} files` : "this file";

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-14 text-center">
      <File size={28} className="text-muted-foreground" aria-hidden />
      <div className="space-y-1">
        <p className="text-sm text-foreground">No preview for {type}</p>
        <p className="max-w-80 text-[13px] text-muted-foreground">Oculus can't show {name} here.</p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button
          variant="outline"
          onClick={() => {
            setProblem(null);
            revealPreview(source).catch((e) => setProblem(String(e)));
          }}
        >
          <FolderOpen size={14} /> {REVEAL_LABEL}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            void copyText(source.path).then((ok) => {
              setCopied(ok);
              if (ok) window.setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? "Copied" : "Copy path"}
        </Button>
      </div>
      {problem && (
        <p role="alert" className="text-[13px] text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}
