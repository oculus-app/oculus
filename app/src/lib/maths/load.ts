import { installMaths, mathsReady, type Glue } from "./engine";

// Vite emits both as same-origin files; bun resolves them as file URLs.
const WASM = new URL("../../../math-core/pkg/oculus_math_bg.wasm", import.meta.url);
const GLUE = new URL("../../../math-core/pkg/oculus_math.js", import.meta.url);

let loading: Promise<void> | null = null;
let copies = 0;

/** A fresh copy of the glue: the same file under a new `?i=`, which the
 *  browser keeps as its own module (Tauri ignores the query when serving it).
 *  Never a `blob:` import, which the app's CSP refuses. */
function glueCopy(): Promise<Glue> {
  const url = new URL(GLUE);
  url.searchParams.set("i", String(++copies));
  return import(/* @vite-ignore */ url.href) as Promise<Glue>;
}

async function fetched(url: URL): Promise<Response> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load the maths engine: ${res.status} for ${url}`);
  return res;
}

/** Fetches, compiles and instantiates the maths engine, once. Started at boot
 *  (`main.tsx`) without waiting; until it resolves `mathsReady()` is false. */
export function loadMaths(): Promise<void> {
  loading ??= (async () => {
    if (mathsReady()) return;
    const bytes = await fetched(WASM).then((r) => r.arrayBuffer());
    await installMaths(await WebAssembly.compile(bytes), glueCopy);
  })();
  return loading;
}
