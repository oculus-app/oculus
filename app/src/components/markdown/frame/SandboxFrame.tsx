import { useLayoutEffect, useRef, type IframeHTMLAttributes, type RefObject, type SyntheticEvent } from "react";
import { FRAME_DOC, FRAME_READY, HOST_FILE } from "../../../../widget-kit/host";

/** The kit's host page, given the kit's URL ending in `/`. */
export const hostUrl = (kitBase: string) => `${kitBase}${HOST_FILE}`;

type FrameProps = Omit<IframeHTMLAttributes<HTMLIFrameElement>, "src" | "srcDoc" | "sandbox" | "ref">;

/**
 * A frame that runs `doc` with `sandbox="allow-scripts"` and never
 * `allow-same-origin`, which would hand the page the app's origin and the
 * Tauri IPC. It loads the kit's host page and posts `doc` once the page says
 * it is ready (or on load, if `FRAME_READY` landed before the listener), rather
 * than `srcdoc`: a `srcdoc` document inherits the app window's CSP and none of
 * its scripts would run (docs/widgets.md#frames-load-the-kits-host-page). A
 * new `doc` is a new frame, as a new `srcdoc` would be.
 */
export function SandboxFrame({
  doc,
  kitBase,
  frameRef,
  onLoad,
  ...rest
}: FrameProps & {
  doc: string;
  /** The kit's URL, ending in `/` (`useKitBase`). */
  kitBase: string;
  frameRef?: RefObject<HTMLIFrameElement | null>;
}) {
  const own = useRef<HTMLIFrameElement>(null);
  const ref = frameRef ?? own;
  const sent = useRef(false);

  const deliver = () => {
    const target = ref.current?.contentWindow;
    if (sent.current || !target) return;
    sent.current = true;
    // The frame's origin is opaque, so `*` is the only target it matches.
    target.postMessage({ type: FRAME_DOC, doc }, "*");
  };

  useLayoutEffect(() => {
    sent.current = false;
    const onMessage = (e: MessageEvent) => {
      const target = ref.current?.contentWindow;
      if (!target || e.origin !== "null" || e.source !== target || e.data?.type !== FRAME_READY) return;
      deliver();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [doc, kitBase, ref]);

  const handleLoad = (e: SyntheticEvent<HTMLIFrameElement>) => {
    deliver();
    onLoad?.(e);
  };

  return (
    <iframe
      key={`${kitBase}\0${doc}`}
      ref={ref}
      sandbox="allow-scripts"
      src={hostUrl(kitBase)}
      onLoad={handleLoad}
      {...rest}
    />
  );
}
