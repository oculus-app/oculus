import { invoke } from "@tauri-apps/api/core";

/** `app_about` (`app/src-tauri/src/shell/about.rs`): the running version and
 *  the licence and notice texts the bundles ship beside the app. */
export interface About {
  version: string;
  license: string;
  notices: string;
}

export function getAbout(): Promise<About> {
  return invoke<About>("app_about");
}
