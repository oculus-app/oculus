import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

// The app window's CSP (docs/frontend.md#the-app-window-runs-under-a-strict-csp),
// its one exception (the Vimeo player a video card frames, in `frame-src`),
// and the one rule that keeps it compatible with sandboxed pages: a frame
// that runs scripts loads the kit's host page, never `srcdoc`, which would
// inherit this policy and run nothing.

const APP = join(import.meta.dir, "../..");
const conf = JSON.parse(readFileSync(join(APP, "src-tauri/tauri.conf.json"), "utf8"));
const csp: Record<string, string> = conf.app.security.csp;

/** The only remote host in the policy: the player a web video card frames. */
const EMBED_HOSTS = ["https://player.vimeo.com"];

test("the app window has a CSP with no eval, no inline script and no remote host but the video embed", () => {
  expect(csp).toBeObject();
  expect(csp["default-src"]).toBe("'self'");
  expect(csp["script-src"]).toBe("'self' 'wasm-unsafe-eval'");
  expect(csp["object-src"]).toBe("'none'");
  expect(csp["base-uri"]).toBe("'none'");
  for (const [directive, sources] of Object.entries(csp)) {
    expect([directive, sources]).not.toEqual([directive, expect.stringMatching(/'unsafe-eval'|(^|\s)\*(\s|$)|https?:(\s|$)/)]);
    // Loopback (the media server) and the platform's own asset and IPC hosts only.
    for (const host of sources.match(/https?:\/\/\S+/g) ?? [])
      if (!(directive === "frame-src" && EMBED_HOSTS.includes(host))) expect([directive, host]).toEqual([directive, expect.stringMatching(/^https?:\/\/(127\.0\.0\.1:\*|asset\.localhost|ipc\.localhost)$/)]);
  }
  expect(csp["script-src"]).not.toContain("'unsafe-inline'");
});

test("Tauri may add script nonces but never a style one, which would void 'unsafe-inline'", () => {
  expect(conf.app.security.dangerousDisableAssetCspModification).toEqual(["style-src"]);
});

function* sources(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* sources(path);
    else if (/\.tsx?$/.test(entry.name)) yield path;
  }
}

test("no frame that runs scripts is a srcdoc", () => {
  const offenders: string[] = [];
  for (const file of sources(join(APP, "src"))) {
    const text = readFileSync(file, "utf8");
    for (const tag of text.match(/<iframe\b[^>]*>/gs) ?? []) {
      const sandbox = /sandbox="([^"]*)"/.exec(tag)?.[1] ?? "";
      if (/srcDoc|srcdoc/.test(tag) && sandbox.includes("allow-scripts"))
        offenders.push(relative(APP, file).split(sep).join("/"));
    }
  }
  expect(offenders).toEqual([]);
});
