import { WarningCircle } from "@phosphor-icons/react";

/**
 * Why a viewer can't draw its file, centred in the pane in `PdfNotice`'s
 * grammar: a warning glyph, a title and the reason as Rust or the parser
 * said it. Used where a file of a kind that has a viewer still can't be
 * shown (an old notebook, an archive Rust can't read, a chapter that failed).
 */
export function ViewerNotice({ title, reason }: { title: string; reason: string }) {
  return (
    <div className="flex flex-1 items-center justify-center px-8 py-14">
      <div className="flex max-w-sm flex-col items-center gap-3 text-center">
        <span className="flex size-10 items-center justify-center rounded-full bg-warning/10 text-warning">
          <WarningCircle size={22} weight="fill" aria-hidden />
        </span>
        <div className="space-y-1">
          <p className="text-sm font-medium text-foreground">{title}</p>
          <p className="text-[13px] text-muted-foreground" data-selectable>
            {reason}
          </p>
        </div>
      </div>
    </div>
  );
}
