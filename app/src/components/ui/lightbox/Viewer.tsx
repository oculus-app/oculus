import { cn } from "@/lib/utils";
import { GUTTER_X, GUTTER_Y, MAX_FIT, type LightboxSize } from "@/components/ui/lightbox/constants";
import { LightboxToolbar } from "@/components/ui/lightbox/LightboxToolbar";
import { useZoomPan } from "@/components/ui/lightbox/useZoomPan";

const GUTTER = { x: GUTTER_X, y: GUTTER_Y };

/** Mounted per open, so every view starts at fit. */
export function Viewer({
  size,
  onClose,
  children,
  scrollerClassName,
  selectableSelector,
  actions,
}: {
  size: LightboxSize;
  onClose: () => void;
  children: React.ReactNode;
  scrollerClassName?: string;
  selectableSelector?: string;
  /** Leads the toolbar (`LightboxToolbar`'s `lead`). */
  actions?: React.ReactNode;
}) {
  const zoom = useZoomPan({ size, gutter: GUTTER, maxFit: MAX_FIT, scaleBy: "transform", selectableSelector });

  return (
    <>
      <div
        ref={zoom.scroller}
        data-canvas
        tabIndex={-1}
        {...zoom.handlers}
        className={cn(
          // `overflow-scroll`, not `auto`: scrollbars appearing mid-zoom would
          // change `clientWidth` and re-centre under the pinch
          // (`scrollbar-gutter` is a no-op in WebKit — see docs/ui.md).
          "flex flex-1 overflow-scroll outline-none",
          scrollerClassName,
          zoom.dragging
            ? // `!` to beat the more specific rules `scrollerClassName` gives
              // the content (the diagram's `svg text`).
              "cursor-grabbing [&_*]:cursor-grabbing! [&_*]:select-none!"
            : "cursor-grab",
        )}
      >
        <div
          ref={zoom.box}
          // No `style` prop: `paint` owns the size. `m-auto`, not
          // `justify-center`, so an oversized picture's start edge stays
          // scrollable. `shrink-0` or flex squeezes it back to the container.
          // `box-content` keeps the gutter outside the zoomed size.
          className="m-auto box-content shrink-0 p-9 pb-20"
        >
          <div
            ref={zoom.host}
            // Natural size, scaled from the corner to sit flush in `box`.
            style={{
              width: size.width,
              height: size.height,
              transformOrigin: "0 0",
              willChange: "transform",
            }}
          >
            {children}
          </div>
        </div>
      </div>

      <LightboxToolbar
        readout={zoom.readout}
        limit={zoom.limit}
        onIn={zoom.zoomIn}
        onOut={zoom.zoomOut}
        onReset={zoom.reset}
        onClose={onClose}
        lead={actions}
      />
    </>
  );
}
