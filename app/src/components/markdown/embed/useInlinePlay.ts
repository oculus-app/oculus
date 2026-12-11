import { useCallback, useState } from "react";
import { useOneInlinePlayer } from "@/components/harness/video/useOneInlinePlayer";

/** Whether a video card is playing in place. It goes back to rest when
 *  another inline player in its pane starts (`useOneInlinePlayer`). */
export function useInlinePlay() {
  const [playing, setPlaying] = useState(false);
  const rest = useCallback(() => setPlaying(false), []);
  useOneInlinePlayer(playing, rest);
  const play = useCallback(() => setPlaying(true), []);
  return { playing, play };
}
