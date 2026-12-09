// `bun run build:internal`: ad-hoc local `.app` bundle on `master` carrying
// both Studio and Okta automated sign-in (`internal-okta`), for internal team
// installs only (docs/auth.md#okta-automated-sign-in-is-internal-only). Refuses
// CI and signed release builds so public bundles stay strictly Okta-free.
import { spawn } from "node:child_process";

if (process.env.CI) {
  console.error("[build:internal] refusing to build an internal Okta bundle in CI");
  process.exit(1);
}
const identity = process.env.APPLE_SIGNING_IDENTITY;
if (identity && identity !== "-") {
  console.error("[build:internal] refusing to build an internal Okta bundle with a release signing identity");
  process.exit(1);
}

const child = spawn("bun", ["run", "tauri", "build", "--features", "internal-okta", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, OCULUS_INTERNAL_OKTA: "1", OCULUS_INTERNAL_BUNDLE: "1" },
  windowsHide: true,
});
child.on("error", (error) => { console.error(error.message); process.exit(1); });
child.on("exit", (code) => process.exit(code ?? 1));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
