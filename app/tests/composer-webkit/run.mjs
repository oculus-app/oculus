// The composer behaviour spec: builds `entry.tsx` (the real Composer on a fake
// Tauri) with Vite into a temporary folder, serves it, and runs `cases.mjs` in
// headless WebKit, one fresh page per case. No window is ever shown.
//
//   node tests/composer-webkit/run.mjs [filter…]   (bun run test:composer)
//
// Playwright is not an app dependency: playwright-core 1.65.0 is installed once
// into a cache folder outside the repo (PLAYWRIGHT_CORE_DIR overrides it), and
// drives Playwright's cached WebKit (`bunx playwright-core@1.65.0 install webkit`).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { homedir, platform, tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cases } from "./cases.mjs";

const PLAYWRIGHT = "1.65.0";
const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, "../..");
const filters = process.argv.slice(2);

function playwrightDir() {
  if (process.env.PLAYWRIGHT_CORE_DIR) return process.env.PLAYWRIGHT_CORE_DIR;
  const cache = platform() === "darwin" ? join(homedir(), "Library/Caches") : join(homedir(), ".cache");
  return join(cache, "oculus-composer-webkit");
}

function loadPlaywright() {
  const dir = playwrightDir();
  const pkg = join(dir, "node_modules/playwright-core/package.json");
  if (!existsSync(pkg) || JSON.parse(readFileSync(pkg, "utf8")).version !== PLAYWRIGHT) {
    console.log(`installing playwright-core@${PLAYWRIGHT} into ${dir}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, dependencies: { "playwright-core": PLAYWRIGHT } }));
    const r = spawnSync("bun", ["install"], { cwd: dir, stdio: "inherit" });
    if (r.status !== 0) throw new Error(`could not install playwright-core into ${dir}`);
  }
  return createRequire(join(dir, "package.json"))("playwright-core");
}

/** Vite, as the app builds, with every import of `composer/editor/ComposerEditor`
 *  routed to `probe.tsx` (which renders the editor `editor.ts` names). */
async function bundle(out) {
  const req = createRequire(join(app, "package.json"));
  const { build } = await import(req.resolve("vite"));
  const react = (await import(req.resolve("@vitejs/plugin-react"))).default;
  const tailwindcss = (await import(req.resolve("@tailwindcss/vite"))).default;
  const probe = join(here, "probe.tsx");
  const own = new Set([probe, join(here, "editor.ts")]);
  const editorSwap = {
    name: "composer-spec:editor",
    enforce: "pre",
    resolveId(source, importer) {
      if (!importer || own.has(importer)) return null;
      // Vite's alias has already turned `@/` into the source folder.
      if (source.endsWith("/components/harness/composer/editor/ComposerEditor")) return probe;
      if (source === "./ComposerEditor" && importer.includes("/components/harness/composer/editor/")) return probe;
      return null;
    },
  };
  const noShadow = {
    name: "composer-spec:no-editor-shadow",
    enforce: "pre",
    load: (id) => (id.includes("/editor/shadow/pkg/") ? "export {};" : null),
  };
  await build({
    configFile: false,
    root: here,
    base: "./",
    mode: "production",
    logLevel: "error",
    cacheDir: join(out, ".vite"),
    plugins: [editorSwap, noShadow, react(), tailwindcss({ optimize: false })],
    resolve: { alias: { "@": join(app, "src") } },
    build: { outDir: join(out, "site"), emptyOutDir: true, minify: false, cssMinify: false, sourcemap: false, reportCompressedSize: false },
  });
  return join(out, "site");
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".woff2": "font/woff2", ".svg": "image/svg+xml" };

function serve(root) {
  const server = createServer((req, res) => {
    const path = join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!path.startsWith(root) || !existsSync(path) || path.endsWith("/")) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "cache-control": "no-store" });
    res.end(readFileSync(path));
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}

const out = mkdtempSync(join(tmpdir(), "composer-webkit-"));
let browser;
let server;
let failed = 0;
try {
  // The composer's imports reach both wasm packages, which are built, not committed.
  for (const [pkg, script] of [["math-core/pkg", "math"], ["whiteboard-core/pkg", "whiteboard"]]) {
    if (!existsSync(join(app, pkg))) throw new Error(`app/${pkg} is missing: run \`bun run ${script}\` first`);
  }
  const { webkit } = loadPlaywright();
  const started = Date.now();
  const site = await bundle(out);
  console.log(`built in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  server = await serve(site);
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  browser = await webkit.launch({ headless: true });

  const chosen = cases.filter((c) => !filters.length || filters.some((f) => c.name.includes(f)));
  const counts = { pass: 0, fail: 0, known: 0, xpass: 0 };
  for (const c of chosen) {
    // A case may set its own window size (`viewport`), else 800 × 800.
    const context = await browser.newContext({ viewport: c.viewport ?? { width: 800, height: 800 } });
    const page = await context.newPage();
    page.setDefaultTimeout(4000);
    const errors = [];
    const logs = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && logs.push(m.text()));
    let error = null;
    const said = [];
    try {
      await page.goto(`${url}#${encodeURIComponent(JSON.stringify(c.setup ?? {}))}`);
      await page.waitForFunction(() => window.__ready === true && window.__handle != null).catch((e) => {
        throw new Error(`the page never mounted the editor: ${e.message}`);
      });
      // The catalogue lands, so a stored `/name` is a chip before the case types.
      await page.waitForFunction(() => window.__skillStore.getState().names != null);
      await page.waitForTimeout(100);
      await c.run(page, (line) => said.push(line));
      if (errors.length) throw new Error(`page error: ${errors[0]}`);
    } catch (e) {
      error = e;
    }
    await context.close();
    // A known failure is a wrong answer; a crash or a timeout in one is a failure.
    const status = !c.known ? (error ? "fail" : "pass") : !error ? "xpass" : error.name === "Mismatch" ? "known" : "fail";
    counts[status] += 1;
    const label = { pass: "pass", fail: "FAIL", known: "known failure", xpass: "UNEXPECTED PASS" }[status];
    console.log(`${label.padEnd(15)} ${c.name}`);
    const notes =
      status === "fail"
        ? [String(error?.message ?? error), ...logs.slice(0, 3).map((l) => `console: ${l.slice(0, 300)}`)]
        : status === "known"
          ? [`why: ${c.known}`, `today: ${error.message}`]
          : status === "xpass"
            ? ["passes now: drop its `known` mark"]
            : [];
    notes.push(...said);
    if (notes.length) console.log(`${" ".repeat(16)}${notes.join("\n").split("\n").join(`\n${" ".repeat(16)}`)}`);
  }
  failed = counts.fail + counts.xpass;
  console.log(`\n${counts.pass} passed, ${counts.known} known failures, ${counts.fail} failed, ${counts.xpass} passed unexpectedly`);
} catch (e) {
  failed = 1;
  console.error(e);
} finally {
  await browser?.close();
  server?.close();
  rmSync(out, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
