import { useSyncExternalStore } from "react";

import { harnessSiteIcons } from "@/lib/harness/extras";

/** Each host's icon once asked for: a data URL, or null when it has none.
 *  Kept for the session, so a return visit draws them at once. */
const icons = new Map<string, string | null>();
const asked = new Set<string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Asks Rust for the icons of the hosts not asked for yet. A failure leaves
 * those rows on their glyphs and lets a later visit ask again.
 */
export function primeSiteIcons(hosts: readonly string[]) {
  const fresh = hosts.filter((h) => !asked.has(h));
  if (fresh.length === 0) return;
  for (const h of fresh) asked.add(h);
  harnessSiteIcons(fresh).then(
    (found) => {
      for (const h of fresh) icons.set(h, found[h] ?? null);
      for (const listener of listeners) listener();
    },
    () => {
      for (const h of fresh) asked.delete(h);
    },
  );
}

/** The icon of `host`, or null while it is unknown or when it has none. */
export function useSiteIcon(host: string | null): string | null {
  return useSyncExternalStore(
    subscribe,
    () => (host ? (icons.get(host) ?? null) : null),
    () => null,
  );
}
