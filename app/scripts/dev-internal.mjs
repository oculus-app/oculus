// `bun run dev:internal`: `tauri dev` with Okta automated sign-in, for the
// team only (docs/auth.md#okta-automated-sign-in-is-internal-only). The env
// var reaches the preflight (keyd and the debug CLI) and Vite; the feature
// reaches the app's own cargo build; other arguments pass through to `tauri
// dev`. Never used by CI or a release.
import { spawn } from "node:child_process";
const child = spawn("bun", ["run", "tauri", "dev", "--features", "internal-okta", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, OCULUS_INTERNAL_OKTA: "1" },
  windowsHide: true,
});
child.on("error", (error) => { console.error(error.message); process.exit(1); });
child.on("exit", (code) => process.exit(code ?? 1));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
