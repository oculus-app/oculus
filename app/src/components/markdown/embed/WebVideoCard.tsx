import { useEffect } from "react";
import { Play } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { OpenBesideIcon } from "@/components/markdown/embed/card/CardActions";
import { CardShell } from "@/components/markdown/embed/card/CardShell";
import { PlayerCard } from "@/components/markdown/embed/card/PlayerCard";
import { Thumbnail } from "@/components/markdown/embed/card/Thumbnail";
import { tagSource } from "@/components/markdown/embed/card/tagSource";
import { useInlinePlay } from "@/components/markdown/embed/useInlinePlay";
import { WebInlinePlayer } from "@/components/markdown/embed/WebInlinePlayer";
import { pauseLibraryVideos } from "@/lib/lectures/media";
import { openLink } from "@/lib/shell/tabRouters";
import { fmtDurationSecs } from "@/lib/lectures/format";
import {
  useWebVideos,
  webVideoEmbed,
  webVideoInfo,
  webVideoKey,
  webVideoUrl,
  type WebVideoProvider,
} from "@/stores/lectures/webVideoStore";

const PROVIDERS: Record<WebVideoProvider, string> = { youtube: "YouTube", vimeo: "Vimeo" };

/**
 * A YouTube or Vimeo video embedded in a Canvas page (`<web-video>`, written
 * by the sync's HTML converter): thumbnail, title, channel and (Vimeo) length
 * from oEmbed. Play plays a Vimeo video in the card, in Vimeo's embed player,
 * with Open beside for its page; a YouTube video's Play opens its page beside
 * (`webVideoEmbed`). ⌘-click opens the page in a new tab. Works without a
 * subject, and with no metadata the card still shows the tag's title and plays.
 */
export function WebVideoCard({
  provider,
  videoId,
  hash,
  title,
}: {
  provider?: string;
  videoId?: string;
  hash?: string;
  title?: string;
}) {
  if (!videoId || !(provider === "youtube" || provider === "vimeo")) return null;
  const h = provider === "vimeo" ? hash?.trim() || undefined : undefined;
  return <Card provider={provider} videoId={videoId} hash={h} title={title?.trim() || undefined} />;
}

/** `hash` is Vimeo's key to an unlisted video, which neither plays nor
 *  answers oEmbed without it. */
function Card({
  provider,
  videoId,
  hash,
  title,
}: {
  provider: WebVideoProvider;
  videoId: string;
  hash?: string;
  title?: string;
}) {
  const info = useWebVideos((s) => s.infos[webVideoKey(provider, videoId)]);

  useEffect(() => {
    void webVideoInfo(provider, videoId, hash).catch(() => {});
  }, [provider, videoId, hash]);

  const meta = info?.status === "ready" ? info.meta : null;
  const name = meta?.title || title || `${PROVIDERS[provider]} video`;
  const url = webVideoUrl(provider, videoId, hash);
  const embed = webVideoEmbed(provider, videoId, hash);
  const inline = useInlinePlay();
  const md = tagSource("web-video", [["provider", provider], ["video-id", videoId], ["hash", hash], ["title", title]]);
  const details = (
    <>
      <span className="truncate">{meta?.author_name || PROVIDERS[provider]}</span>
      {meta?.duration_s != null && (
        <span className="tabular-nums">{fmtDurationSecs(Math.round(meta.duration_s))}</span>
      )}
    </>
  );
  const beside = (
    <OpenBesideIcon
      onClick={(e) => {
        pauseLibraryVideos();
        void openLink(url, e.metaKey);
      }}
    />
  );
  if (inline.playing && embed) {
    return (
      <PlayerCard md={md} title={name} meta={details} actions={beside}>
        <WebInlinePlayer embed={embed} title={name} />
      </PlayerCard>
    );
  }
  return (
    <CardShell
      md={md}
      thumbnail={<Thumbnail key={meta?.thumbnail_url} src={meta?.thumbnail_url} />}
      title={name}
      meta={details}
      actions={
        <>
          <Button
            title={embed ? undefined : url}
            onClick={(e) => (embed && !e.metaKey ? inline.play() : void openLink(url, e.metaKey))}
          >
            <Play weight="fill" />
            Play
          </Button>
          {embed && beside}
        </>
      }
    />
  );
}
