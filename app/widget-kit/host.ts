/**
 * The page every script-running sandboxed frame loads (docs/widgets.md#frames-load-the-kits-host-page),
 * served beside the kit at `host.html`. A `srcdoc` frame inherits the app
 * window's CSP, which allows no inline script, so a frame instead loads this
 * page from the media server, says it is ready, and writes the one document
 * its parent then posts. It writes only inside a sandbox without
 * `allow-same-origin` (an opaque origin), so a page elsewhere that frames it
 * unsandboxed cannot run code on the media server's origin.
 */
export const FRAME_READY = "oculus-frame-ready";
export const FRAME_DOC = "oculus-frame-doc";

/** The host page's file name in the kit. */
export const HOST_FILE = "host.html";

const HOST_SCRIPT = `(function(){if(self.origin!=="null")return;var done=false;addEventListener("message",function(e){var d=e.data;if(done||e.source!==parent||!d||d.type!==${JSON.stringify(FRAME_DOC)}||typeof d.doc!=="string")return;done=true;document.open();document.write(d.doc);document.close()});parent.postMessage({type:${JSON.stringify(FRAME_READY)}},"*")})();`;

export const HOST_HTML = `<!doctype html><html><head><meta charset="utf-8"><script>${HOST_SCRIPT}</script></head><body></body></html>`;
