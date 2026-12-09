/** A dev server or a `VITE_COMPANION_DIAGNOSTICS=1` build (vite.companion.config.ts):
 *  only these show the gesture overlay's button and probe for a diagnostics
 *  receiver. Constant at build time, so a shipped page carries neither. */
export const COMPANION_DIAGNOSTICS: boolean =
  import.meta.env.DEV || import.meta.env.VITE_COMPANION_DIAGNOSTICS === "1";
