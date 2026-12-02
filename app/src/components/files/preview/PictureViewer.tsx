import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { convertFileSrc } from "@tauri-apps/api/core";
import { PaneToolbar } from "@/components/tabs/PaneHeader";
import { MAX_FIT, type LightboxSize } from "@/components/ui/lightbox/constants";
import { useZoomPan } from "@/components/ui/lightbox/useZoomPan";
import { ZoomSteps } from "@/components/ui/lightbox/ZoomSteps";
import { LoadingFill } from "@/components/ui/layout/PageParts";
import { useDataDir } from "@/hooks/backend/useDataDir";
import { fileKindOf } from "@/lib/files/kinds";
import { cn } from "@/lib/utils";
import { usePreviewChrome } from "./chrome";
import { ReadError } from "./views";

/** Room around the picture at fit, in px (`p-6` each side). */
const GUTTER = { x: 48, y: 48 };

/** An SVG with no size of its own draws at the `<img>` default. */
const NO_SIZE: LightboxSize = { width: 300, height: 150 };

/**
 * A picture in a pane, fitted to it, with the lightbox's zoom (`useZoomPan`):
 * − / % / + in the toolbar row, ⌘-wheel and pinch about the pointer, a drag
 * to pan once it overflows (the viewer's own scroll, with no scrollbars
 * drawn), double-click between fit and 100%, and + − 0 while focused. The
 * `<img>` is sized to the scale shown, never to its natural size until the
 * zoom asks: a 12k px scan opens fitted. A bitmap never fits larger than
 * itself; an SVG, which stays sharp, fits up to the lightbox's cap. Always
 * an `<img>`, so an SVG's scripts never run. Its pixel size goes in the
 * header's meta and the zoom in the host's row (`PreviewChrome`), or in a
 * row of its own with `actions` where there is no host.
 */
export function PictureViewer({ path, name, actions }: { path: string; name: string; actions?: ReactNode }) {
  const dataDir = useDataDir();
  const src = dataDir ? convertFileSrc(`${dataDir}/${path}`) : null;
  const [probe, setProbe] = useState<{ src: string; size: LightboxSize | null } | null>(null);

  // The natural size first, from the response alone: the probe is never
  // drawn, so the picture is decoded once, by the `<img>` at its fitted size.
  useEffect(() => {
    if (!src) return;
    let live = true;
    const image = new Image();
    image.onload = () =>
      live && setProbe({ src, size: { width: image.naturalWidth || NO_SIZE.width, height: image.naturalHeight || NO_SIZE.height } });
    image.onerror = () => live && setProbe({ src, size: null });
    image.src = src;
    return () => {
      live = false;
      image.onload = null;
      image.onerror = null;
    };
  }, [src]);

  if (!src || probe?.src !== src) return <LoadingFill />;
  if (!probe.size) return <ReadError message="The picture didn't load." name={name} source={{ kind: "library", path }} />;
  return <Zoomed key={src} src={src} size={probe.size} name={name} actions={actions} />;
}

function Zoomed({ src, size, name, actions }: { src: string; size: LightboxSize; name: string; actions?: ReactNode }) {
  const vector = fileKindOf(name).ext === "svg";
  const zoom = useZoomPan({
    size,
    gutter: GUTTER,
    maxFit: vector ? MAX_FIT : 1,
    scaleBy: "size",
    floorAtFit: true,
    refitOnResize: true,
  });
  const chrome = usePreviewChrome();
  const setMeta = chrome?.setMeta;
  useEffect(() => setMeta?.(`${size.width} × ${size.height}`), [setMeta, size.width, size.height]);

  const steps = (
    <ZoomSteps
      readout={zoom.readout}
      atMin={zoom.limit === "min"}
      atMax={zoom.limit === "max"}
      onOut={zoom.zoomOut}
      onIn={zoom.zoomIn}
      onReset={zoom.reset}
      resetLabel="Fit"
    />
  );
  const { onKeyDown, ...pointer } = zoom.handlers;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {chrome?.tools ? (
        createPortal(steps, chrome.tools)
      ) : (
        <PaneToolbar
          end={
            <>
              <div className="flex items-center gap-0.5 text-xs text-muted-foreground">{steps}</div>
              {actions}
            </>
          }
        />
      )}
      <div
        ref={zoom.scroller}
        tabIndex={-1}
        // ⌘+ and ⌘− stay the app's own zoom; bare + − 0 are the picture's.
        onKeyDown={(e) => !e.metaKey && !e.ctrlKey && onKeyDown(e)}
        {...pointer}
        className={cn(
          // Scrolled, never showing a scrollbar: the pane pans under the hand.
          "flex min-h-0 flex-1 overflow-scroll outline-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          zoom.dragging ? "cursor-grabbing" : zoom.pannable && "cursor-grab",
        )}
      >
        <div ref={zoom.box} className="m-auto box-content shrink-0 p-6">
          {/* No `style` prop: `paint` owns the size. */}
          <div ref={zoom.host}>
            <img src={src} alt={name} decoding="async" draggable={false} className="block h-full w-full select-none" />
          </div>
        </div>
      </div>
    </div>
  );
}
