import type { ReactNode } from "react";

/**
 * A video card while it plays: the player in a black 16:9 frame no wider than
 * 571px, over one row with the name, the meta and the icon actions. Like
 * `CardShell` it carries the tag as `data-md`.
 */
export function PlayerCard({
  md,
  title,
  titleHint,
  meta,
  actions,
  children,
}: {
  md: string;
  title: string;
  titleHint?: string;
  meta?: ReactNode;
  actions: ReactNode;
  children: ReactNode;
}) {
  return (
    <span
      data-md={md}
      className="my-3 block w-full max-w-[571px] select-none overflow-hidden rounded-xl border border-border bg-card"
    >
      <span className="relative flex aspect-video w-full overflow-hidden bg-black">{children}</span>
      <span className="flex h-10 items-center gap-2 border-t border-border-subtle pr-1.5 pl-3">
        <span className="min-w-0 truncate text-[13px] font-medium text-foreground" title={titleHint ?? title}>
          {title}
        </span>
        <span className="flex min-w-0 shrink items-center gap-2 overflow-hidden whitespace-nowrap text-xs text-muted-foreground">
          {meta}
        </span>
        <span className="flex-1" />
        <span className="flex shrink-0 items-center gap-0.5">{actions}</span>
      </span>
    </span>
  );
}
