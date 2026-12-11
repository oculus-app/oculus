/// <reference types="vite/client" />

/** Okta automated sign-in is built in: an internal build only
 *  (`vite.config.ts`). False in every published build and in tests. */
declare const __INTERNAL_OKTA__: boolean;
