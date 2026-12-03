import { createContext, useCallback, useContext, useMemo, useState } from "react";

/**
 * What a viewer inside `FilePreview` may put in its host page's chrome: its
 * controls at the end of the host's toolbar row (`FacesToolbar`), and a
 * muted fact after the file's name in the header (`PaneTrail`'s `meta`) —
 * the picture viewer's zoom and its pixel size. A viewer with no host (a
 * lesson's picture) draws its own row instead.
 */
export interface PreviewChrome {
  /** The slot in the host's toolbar row, before Preview/Source; null when
   *  the host has no row for this file. */
  tools: HTMLElement | null;
  /** The header's meta for the file shown; null clears it. */
  setMeta: (meta: string | null) => void;
}

const PreviewChromeContext = createContext<PreviewChrome | null>(null);

export const PreviewChromeProvider = PreviewChromeContext.Provider;

export function usePreviewChrome(): PreviewChrome | null {
  return useContext(PreviewChromeContext);
}

/** The host's half for the file at `path`: the meta its header shows, the
 *  ref for its toolbar row's slot, and the value to provide. A meta belongs
 *  to its path, so another file never shows the last one's. */
export function usePreviewChromeHost(path: string) {
  const [held, setHeld] = useState<{ path: string; meta: string | null }>({ path, meta: null });
  const [tools, setTools] = useState<HTMLElement | null>(null);
  const setMeta = useCallback((meta: string | null) => setHeld({ path, meta }), [path]);
  const chrome = useMemo<PreviewChrome>(() => ({ tools, setMeta }), [tools, setMeta]);
  return { meta: held.path === path ? held.meta : null, toolsRef: setTools, chrome };
}
