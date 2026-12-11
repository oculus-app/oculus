/** What the one sound can silence: a media element, or a web embed's player. */
export type Pausable = Pick<HTMLMediaElement, "paused" | "pause">;

/** Library media's own elements (`VideoFileViewer`, Studio's players and
 *  narration clips) and the web embeds playing in video cards, so a lecture or
 *  other library media starting can silence them; the lecture's are
 *  `lib/lectures/playback/`'s. */
const libraryVideos = new Set<Pausable>();

export function registerLibraryVideo(v: Pausable): () => void {
  libraryVideos.add(v);
  return () => void libraryVideos.delete(v);
}

/** Pause every library video but `except`. */
export function pauseLibraryVideos(except?: Pausable) {
  for (const v of libraryVideos) if (v !== except && !v.paused) v.pause();
}
