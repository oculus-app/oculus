import { citationText } from "@/lib/citations";
import { openCitation } from "@/lib/files/openFile";
import { copyText } from "@/lib/utils";
import type { ClipRef } from "./refs";

/** The clip as one reference, `<folder>#t=<from>-<to>`, as a chip copies it. */
export const clipText = (clip: ClipRef) => citationText({ path: clip.folder, at: clip.from, until: clip.to });

/** The whole recording beside the chat at the stretch's start, or with
 *  `newTab` (⌘-click) in a tab of its own (`openCitation`'s lecture route). */
export function openClipLecture(clip: ClipRef, newTab = false) {
  openCitation({ path: clip.folder, at: clip.from }, newTab);
}

export function copyClipLink(clip: ClipRef) {
  void copyText(clipText(clip));
}
