import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { clientMarkup } from "../clientMarkup";

const client = clientMarkup();
let html: () => Promise<string>;
let sync: typeof import("@/stores/sync/syncStore");

// The rail's imports reach modules that listen on `window` as they load.
beforeAll(async () => {
  client.install();
  const { default: Sidebar } = await import("@/components/sidebar/Sidebar");
  const { TooltipProvider } = await import("@/components/ui/tooltip");
  sync = await import("@/stores/sync/syncStore");
  html = () => client.render(<TooltipProvider><Sidebar collapsed={false} /></TooltipProvider>);
});
afterAll(client.restore);

describe("the rail's Sync item", () => {
  const busyDots = async () => {
    const out = await html();
    const item = out.slice(out.indexOf('aria-label="Sync"'), out.indexOf('aria-label="Settings"'));
    return item.match(/pulse-dot/g)?.length ?? 0;
  };

  test("pulses while a sync runs and goes quiet when it ends", async () => {
    expect(await busyDots()).toBe(0);
    sync.useSyncStore.getState().begin(9, [{ id: 1, code: "COMP30026_2026_SM2" }]);
    expect(await busyDots()).toBe(1);
    sync.useSyncStore.getState().complete(1, false);
    expect(await busyDots()).toBe(0);
  });
});
