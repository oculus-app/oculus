import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

/** Ad-hoc local-only internal bundle (`bun run build:internal`): refused in CI
 *  and under any release signing identity so public bundles stay clear. */
function internalBundleBuild(): boolean {
  // @ts-expect-error process is a nodejs global
  const env = process.env;
  return (
    env.OCULUS_INTERNAL_BUNDLE === "1"
    && !env.CI
    && (!env.APPLE_SIGNING_IDENTITY || env.APPLE_SIGNING_IDENTITY === "-")
  );
}

/** Okta automated sign-in is for `bun run dev:internal` (or an ad-hoc local
 *  `bun run build:internal` bundle): a normal `vite build` never carries it,
 *  even when `OCULUS_INTERNAL_OKTA=1` is set, and CI never serves it. */
function internalOkta(command: "serve" | "build"): boolean {
  // @ts-expect-error process is a nodejs global
  const env = process.env;
  return command === "serve"
    ? env.OCULUS_INTERNAL_OKTA === "1" && !env.CI
    : internalBundleBuild();
}

/** In every normal build, the two Okta automated sign-in components are
 *  replaced by empty ones before Rollup reads them, so none of their text or
 *  commands reaches `dist/`. */
function noInternalOktaInBuild(): Plugin {
  const stubs: Record<string, string> = {
    "/settings/web/AutoSignIn.tsx": "export function AutoSignIn() { return null; }",
    "/onboarding/canvas/NeverSignInAgain.tsx":
      "export function NeverSignInAgain() { return null; }",
  };
  return {
    name: "oculus:no-internal-okta-in-build",
    apply: "build",
    enforce: "pre",
    load: (id) => {
      if (internalBundleBuild()) return null;
      const file = id.split("?")[0].replaceAll("\\", "/");
      const stub = Object.entries(stubs).find(([end]) => file.endsWith(end));
      return stub ? stub[1] : null;
    },
  };
}

/** Editor shadow mode is dev-only (docs/editor-core.md). Its loader's import
 *  of the wasm glue is dead code in a release build, but Rollup loads the glue
 *  anyway, and the glue's `new URL(wasm, import.meta.url)` would ship the wasm. */
function noEditorShadowInBuild(): Plugin {
  return {
    name: "oculus:no-editor-shadow-in-build",
    apply: "build",
    enforce: "pre",
    load: (id) => (id.includes("/editor/shadow/pkg/") ? "export {};" : null),
  };
}

// https://vite.dev/config/
export default defineConfig(async ({ command }) => ({
  plugins: [react(), tailwindcss(), noEditorShadowInBuild(), noInternalOktaInBuild()],
  define: {
    __INTERNAL_OKTA__: JSON.stringify(internalOkta(command)),
  },
  // Per checkout, not in node_modules: a worktree that symlinks the main
  // checkout's node_modules would otherwise re-optimize the live dev server's deps.
  cacheDir: ".vite",
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
