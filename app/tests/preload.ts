import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { installMaths, type Glue } from "@/lib/maths/engine";

// r3f has no `exports` map, so bun loads its CommonJS build, whose
// `require("three")` fails once a test has imported three as an ES module.
// Its ES build is what the widget kit's bundler uses anyway.
Bun.plugin({
  name: "r3f-es-build",
  setup(build) {
    build.onLoad({ filter: /@react-three\/fiber\/dist\/react-three-fiber\.cjs\.js$/ }, () => ({
      contents: 'export * from "./react-three-fiber.esm.js";',
      loader: "js",
    }));
  },
});

// Vite defines it at build time (`vite.config.ts`); tests run the published
// build's paths.
(globalThis as { __INTERNAL_OKTA__?: boolean }).__INTERNAL_OKTA__ ??= false;

const wasm = fileURLToPath(new URL("../math-core/pkg/oculus_math_bg.wasm", import.meta.url));
if (!existsSync(wasm)) {
  throw new Error(`${wasm} is missing: run \`bun run math\` in app/ (\`bun run test\` does it first)`);
}
// bun keeps one module per file whatever its query, so the app's `?i=` copies
// (`load.ts`) would share one instance here; each copy comes from a blob instead.
const glueSource = await Bun.file(new URL("../math-core/pkg/oculus_math.js", import.meta.url)).text();
const mathsWasm = await Bun.file(wasm).arrayBuffer();
await installMaths(await WebAssembly.compile(mathsWasm), async () => {
  const url = URL.createObjectURL(new Blob([glueSource], { type: "text/javascript" }));
  try {
    return (await import(url)) as Glue;
  } finally {
    URL.revokeObjectURL(url);
  }
});

// Radix decides once, as it loads, whether its layout effects run: with no
// document they never do, and no portal (a popover, a tooltip) ever mounts.
// Test files make their own document after this, so it loads under a stand-in.
const bare = !("document" in globalThis);
if (bare) Object.assign(globalThis, { document: {} });
await import("@radix-ui/react-use-layout-effect");
if (bare) Reflect.deleteProperty(globalThis, "document");

// linkedom's `dispatchEvent` writes `_path`, `eventPhase`, `currentTarget` and
// `target` on the event, which the runtime's own `Event` refuses. A Radix focus
// scope's unmount timer can fire after its test file handed the globals back,
// and dispatch one: it gets writable own copies first.
const { EventTarget: DomEventTarget } = await import("linkedom");
const dispatch = DomEventTarget.prototype.dispatchEvent;
DomEventTarget.prototype.dispatchEvent = function (this: EventTarget, event: Event) {
  if (!("_path" in event)) {
    const own = (value: unknown) => ({ value, writable: true, configurable: true });
    Object.defineProperties(event, {
      _path: own([]),
      eventPhase: own(Event.NONE),
      currentTarget: own(null),
      target: own(null),
    });
  }
  return dispatch.call(this, event);
};
