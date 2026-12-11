import { useCallback, useEffect, useRef } from "react";
import { useTabActive } from "@/components/tabs/TabContext";
import { pauseLibraryVideos, registerLibraryVideo } from "@/lib/lectures/media";
import { pauseLecturePlayback } from "@/lib/lectures/playback";
import type { WebEmbed } from "@/stores/lectures/webVideoStore";

/**
 * A web video playing in its card, in the provider's own embed player.
 * Mounting it pauses the lecture and library media; either of them starting,
 * or its tab going to the back, pauses it.
 */
export function WebInlinePlayer({ embed, title }: { embed: WebEmbed; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const pause = useCallback(
    () => frame.current?.contentWindow?.postMessage(embed.pause, embed.origin),
    [embed.pause, embed.origin],
  );
  useEffect(() => {
    pauseLecturePlayback();
    pauseLibraryVideos();
    return registerLibraryVideo({ paused: false, pause });
  }, [pause]);
  const onScreen = useTabActive();
  useEffect(() => {
    if (!onScreen) pause();
  }, [onScreen, pause]);
  return (
    <iframe
      ref={frame}
      src={embed.src}
      title={title}
      // No top navigation and no popups for the provider's page.
      sandbox="allow-scripts allow-same-origin allow-presentation"
      allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
      allowFullScreen
      referrerPolicy="strict-origin-when-cross-origin"
      className="size-full border-0"
    />
  );
}
