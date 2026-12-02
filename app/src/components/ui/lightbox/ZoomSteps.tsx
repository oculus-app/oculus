import type { ReactNode, Ref } from "react";
import { MagnifyingGlassMinus, MagnifyingGlassPlus } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/**
 * Out, the size (a click fits), in: the zoom grammar the PDF's floating pill
 * and the picture viewer's toolbar row share. The size is `percent`, or a
 * span `readout` that a zoom engine writes itself so a frame renders no
 * React (`useZoomPan`). The caller places it and gives it its ground.
 */
export function ZoomSteps({
  percent,
  readout,
  atMin,
  atMax,
  onOut,
  onIn,
  onReset,
  resetLabel,
}: {
  percent?: number;
  readout?: Ref<HTMLSpanElement>;
  atMin: boolean;
  atMax: boolean;
  onOut: () => void;
  onIn: () => void;
  onReset: () => void;
  /** What a click on the size does: "Fit page", "Fit". */
  resetLabel: string;
}) {
  return (
    <>
      <Step label="Zoom out" onClick={onOut} disabled={atMin}>
        <MagnifyingGlassMinus size={14} />
      </Step>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={onReset}
            aria-label={resetLabel}
            className="w-11 cursor-pointer text-center tabular-nums transition-colors hover:text-foreground"
          >
            {percent != null ? `${Math.round(percent)}%` : <span ref={readout} />}
          </button>
        </TooltipTrigger>
        <TooltipContent>{resetLabel}</TooltipContent>
      </Tooltip>
      <Step label="Zoom in" onClick={onIn} disabled={atMax}>
        <MagnifyingGlassPlus size={14} />
      </Step>
    </>
  );
}

function Step({ label, onClick, disabled, children }: {
  label: string;
  onClick: () => void;
  disabled: boolean;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" onClick={onClick} disabled={disabled} aria-label={label}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
