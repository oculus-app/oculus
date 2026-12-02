import { ZoomSteps } from "@/components/ui/lightbox/ZoomSteps";
import { MAX_ZOOM, MIN_ZOOM } from "./layout";

/** One press, as a ratio. */
const ZOOM_STEP = 1.1;

/**
 * The viewer's zoom, floating over the pages' bottom left corner in the
 * lightbox toolbar's grammar (`ZoomSteps`): out, the size (a click fits the
 * page), in. Glass over the page (a see-through ground that blurs what is
 * under it, never `opacity`, which would thin the blur too) until the
 * pointer or keyboard focus is on it. Only the pill takes clicks.
 */
export function PdfZoom({ scale, onZoom, onReset }: {
  scale: number;
  onZoom: (factor: number) => void;
  onReset: () => void;
}) {
  return (
    <div className="pointer-events-none absolute bottom-3 left-3 flex">
      <div className="pointer-events-auto flex items-center gap-0.5 rounded-full bg-card/30 p-1 text-xs text-foreground backdrop-blur-md transition-colors hover:bg-card/70 has-[:focus-visible]:bg-card/70">
        <ZoomSteps
          percent={scale * 100}
          atMin={scale <= MIN_ZOOM}
          atMax={scale >= MAX_ZOOM}
          onOut={() => onZoom(1 / ZOOM_STEP)}
          onIn={() => onZoom(ZOOM_STEP)}
          onReset={onReset}
          resetLabel="Fit page"
        />
      </div>
    </div>
  );
}
