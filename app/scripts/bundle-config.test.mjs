// The release bundle is only coherent if three things agree: the sidecars and
// keyd's helper app the tauri configs list, the beforeBuildCommand that
// produces each, and CI, which must produce them before cargo needs them. A
// sidecar added to one and not the others is a bundle that builds locally and
// ships without it (keyd, once).
import { expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { KEYD_IDENTIFIER, cargoArgs, codesignArgs, signingIdentity, verifyArgs } from "./keyd-build.mjs";
import { app, cliBuildArgs, keydHelperApp } from "./runtime.mjs";

const rust = join(app, "src-tauri");
const json = (p) => JSON.parse(readFileSync(p, "utf8"));
const base = json(join(rust, "tauri.conf.json"));
const macos = json(join(rust, "tauri.macos.conf.json"));
const pkg = json(join(app, "package.json"));
const ci = Bun.YAML.parse(readFileSync(join(app, "..", ".github", "workflows", "ci.yml"), "utf8"));
const release = Bun.YAML.parse(readFileSync(join(app, "..", ".github", "workflows", "release.yml"), "utf8"));

const baseBins = base.bundle.externalBin;
const macosBins = macos.bundle.externalBin;
const macosFiles = macos.bundle.macOS?.files ?? {};
const before = base.build.beforeBuildCommand;
const paths = readFileSync(join(app, "keyd", "core", "src", "paths.rs"), "utf8");

// The script in beforeBuildCommand that produces each sidecar.
const producers = {
  "binaries/ffmpeg": "bun run ffmpeg",
  "binaries/oculus": "bun run stage-cli",
  "binaries/apple-speech": "bun run speech",
  "binaries/whisper-cli": "bun run whisper",
  "binaries/llama-server": "bun run llama",
  [`binaries/${keydHelperApp}`]: "bun run stage-keyd",
};

test("macOS's externalBin repeats the base list and adds the macOS sidecars", () => {
  // Merge patches replace arrays, so the macOS file must list everything.
  expect(macosBins.slice(0, baseBins.length)).toEqual(baseBins);
  expect(macosBins.slice(baseBins.length).sort()).toEqual([
    "binaries/apple-speech",
    "binaries/llama-server",
    "binaries/whisper-cli",
  ]);
});

test("keyd ships on macOS only, as a helper app nested in the bundle", () => {
  // A directory, so `bundle.macOS.files`, which Tauri copies without
  // re-signing; an externalBin is a single file Tauri re-signs.
  for (const bin of [...baseBins, ...macosBins]) expect(bin).not.toContain("keyd");
  expect(base.bundle.macOS.files).toBeUndefined();
  expect(macosFiles).toEqual({ [`Helpers/${keydHelperApp}`]: `binaries/${keydHelperApp}` });
  // Merge patches merge objects, so the base signing settings still apply.
  expect(macos.bundle.macOS.signingIdentity).toBeUndefined();
});

test("the helper's name and identifier match keyd's own", () => {
  const helper = paths.match(/pub const HELPER: &str = "([^"]+)";/)?.[1];
  expect(`${helper}.app`).toBe(keydHelperApp);
  const plist = readFileSync(join(app, "keyd", "bundle", "Info.plist"), "utf8").replaceAll("\r\n", "\n");
  expect(plist).toContain(`<key>CFBundleIdentifier</key>\n    <string>${KEYD_IDENTIFIER}</string>`);
  expect(plist).toContain(`<key>CFBundleName</key>\n    <string>${helper}</string>`);
});

test("beforeBuildCommand produces every sidecar and keyd's helper", () => {
  for (const bin of [...macosBins, ...Object.values(macosFiles)]) {
    expect(producers[bin], `no producer known for ${bin}`).toBeDefined();
    expect(before, bin).toContain(producers[bin]);
  }
});

test("beforeBuildCommand's CLI reference reads the CLI stage-cli just staged", () => {
  // Rebuilding it after staging would compile the app again.
  expect(before).toContain("bun run stage-cli && bun run docs:cli --staged");
});

test("every producer is a package script over a script that exists", () => {
  for (const command of Object.values(producers)) {
    const script = command.replace("bun run ", "");
    const run = pkg.scripts[script];
    expect(run, script).toBeDefined();
    expect(existsSync(join(app, run.replace(/^(node|bun) /, ""))), run).toBe(true);
  }
});

test("CI builds and stages keyd's helper as the bundle would carry it", () => {
  for (const name of ["check", "windows"]) {
    const runs = ci.jobs[name].steps.map((step) => step.run ?? "");
    expect(runs).toContain("bun run stage-keyd");
    expect(runs.indexOf("bun run stage-keyd")).toBeLessThan(runs.indexOf("bun run stage-cli"));
  }
});

test("the bundled keyd is built without the dev feature, and the dev one with it", () => {
  expect(cargoArgs("bundle", "x")).not.toContain("dev");
  expect(cargoArgs("bundle", "x")).not.toContain("--features");
  expect(cargoArgs("dev", "x").join(" ")).toContain("--features dev");
  for (const variant of ["dev", "bundle"]) expect(cargoArgs(variant, "x")).toContain("--locked");
});

/** Runs `body` with the environment of an internal dev build, outside CI. */
function asInternalBuild(body) {
  const saved = {
    okta: process.env.OCULUS_INTERNAL_OKTA,
    bundle: process.env.OCULUS_INTERNAL_BUNDLE,
    ci: process.env.CI,
    identity: process.env.APPLE_SIGNING_IDENTITY,
  };
  process.env.OCULUS_INTERNAL_OKTA = "1";
  delete process.env.OCULUS_INTERNAL_BUNDLE;
  delete process.env.CI;
  delete process.env.APPLE_SIGNING_IDENTITY;
  try {
    body();
  } finally {
    for (const [key, name] of [
      ["okta", "OCULUS_INTERNAL_OKTA"],
      ["bundle", "OCULUS_INTERNAL_BUNDLE"],
      ["ci", "CI"],
      ["identity", "APPLE_SIGNING_IDENTITY"],
    ]) {
      if (saved[key] === undefined) delete process.env[name];
      else process.env[name] = saved[key];
    }
  }
}

test("no release turns on Okta automated sign-in", () => {
  const text = readFileSync(join(app, "..", ".github", "workflows", "release.yml"), "utf8");
  expect(text).not.toContain("internal-okta");
  expect(text).not.toContain("OCULUS_INTERNAL_OKTA");
  expect(text).not.toContain("OCULUS_INTERNAL_BUNDLE");
  expect(text).not.toContain("build:internal");
  expect(before).not.toContain("internal-okta");
  expect(before).not.toContain("dev:internal");
  expect(before).not.toContain("build:internal");
  expect(before).not.toContain("OCULUS_INTERNAL_BUNDLE");
});

test("the bundled keyd and CLI never take internal-okta, even in an internal dev environment", () => {
  asInternalBuild(() => {
    expect(cargoArgs("bundle", "x").join(" ")).not.toContain("internal-okta");
    expect(cargoArgs("bundle", "x")).not.toContain("dev");
    expect(cargoArgs("bundle", "x")).not.toContain("--features");
    expect(cliBuildArgs("release").join(" ")).not.toContain("internal-okta");
    // The internal dev build itself does take it.
    expect(cargoArgs("dev", "x").join(" ")).toContain("--features dev,internal-okta");
    expect(cliBuildArgs("debug").join(" ")).toContain("--features internal-okta");
  });
  // CI never builds it, whatever the environment asks.
  asInternalBuild(() => {
    process.env.CI = "true";
    for (const variant of ["dev", "bundle"]) {
      expect(cargoArgs(variant, "x").join(" ")).not.toContain("internal-okta");
    }
    expect(cliBuildArgs("debug").join(" ")).not.toContain("internal-okta");
  });
});

test("build:internal includes internal-okta only for ad-hoc local builds, never in CI or signed releases", async () => {
  const { default: config } = await import(join(app, "vite.config.ts"));
  const src = join(app, "src", "components");
  const script = readFileSync(join(app, "scripts", "build-internal.mjs"), "utf8");
  expect(script).toContain("process.env.CI");
  expect(script).toContain("APPLE_SIGNING_IDENTITY");
  expect(script).toContain('OCULUS_INTERNAL_BUNDLE: "1"');

  const saved = {
    okta: process.env.OCULUS_INTERNAL_OKTA,
    bundle: process.env.OCULUS_INTERNAL_BUNDLE,
    ci: process.env.CI,
    identity: process.env.APPLE_SIGNING_IDENTITY,
  };
  process.env.OCULUS_INTERNAL_OKTA = "1";
  process.env.OCULUS_INTERNAL_BUNDLE = "1";
  delete process.env.CI;
  delete process.env.APPLE_SIGNING_IDENTITY;
  try {
    expect(cargoArgs("bundle", "x").join(" ")).toContain("--features internal-okta");
    expect(cargoArgs("bundle", "x")).not.toContain("dev");
    expect(cliBuildArgs("release").join(" ")).toContain("--features internal-okta");
    const internalBuild = await config({ command: "build", mode: "production" });
    expect(internalBuild.define.__INTERNAL_OKTA__).toBe("true");
    const strip = internalBuild.plugins.flat().find((p) => p?.name === "oculus:no-internal-okta-in-build");
    for (const file of ["settings/web/AutoSignIn.tsx", "onboarding/canvas/NeverSignInAgain.tsx"]) {
      expect(strip.load(join(src, file))).toBeNull();
    }

    // Any Developer ID signing identity or CI environment strips it back out.
    process.env.APPLE_SIGNING_IDENTITY = "Developer ID Application: Example (ABCDE12345)";
    expect(cargoArgs("bundle", "x").join(" ")).not.toContain("internal-okta");
    expect(cliBuildArgs("release").join(" ")).not.toContain("internal-okta");
    const signedBuild = await config({ command: "build", mode: "production" });
    expect(signedBuild.define.__INTERNAL_OKTA__).toBe("false");
    expect(strip.load(join(src, "settings/web/AutoSignIn.tsx"))).toMatch(/return null;/);

    delete process.env.APPLE_SIGNING_IDENTITY;
    process.env.CI = "true";
    expect(cargoArgs("bundle", "x").join(" ")).not.toContain("internal-okta");
    expect(cliBuildArgs("release").join(" ")).not.toContain("internal-okta");
    const ciBuild = await config({ command: "build", mode: "production" });
    expect(ciBuild.define.__INTERNAL_OKTA__).toBe("false");
    expect(strip.load(join(src, "onboarding/canvas/NeverSignInAgain.tsx"))).toMatch(/return null;/);
  } finally {
    for (const [key, name] of [
      ["okta", "OCULUS_INTERNAL_OKTA"],
      ["bundle", "OCULUS_INTERNAL_BUNDLE"],
      ["ci", "CI"],
      ["identity", "APPLE_SIGNING_IDENTITY"],
    ]) {
      if (saved[key] === undefined) delete process.env[name];
      else process.env[name] = saved[key];
    }
  }
});

test("a Vite build drops Okta automated sign-in, even in an internal environment", async () => {
  const saved = {
    okta: process.env.OCULUS_INTERNAL_OKTA,
    bundle: process.env.OCULUS_INTERNAL_BUNDLE,
    ci: process.env.CI,
  };
  process.env.OCULUS_INTERNAL_OKTA = "1";
  delete process.env.OCULUS_INTERNAL_BUNDLE;
  delete process.env.CI;
  try {
    const { default: config } = await import(join(app, "vite.config.ts"));
    const build = await config({ command: "build", mode: "production" });
    expect(build.define.__INTERNAL_OKTA__).toBe("false");
    const strip = build.plugins.flat().find((p) => p?.name === "oculus:no-internal-okta-in-build");
    expect(strip.apply).toBe("build");
    const src = join(app, "src", "components");
    for (const file of ["settings/web/AutoSignIn.tsx", "onboarding/canvas/NeverSignInAgain.tsx"]) {
      expect(strip.load(join(src, file))).toMatch(/return null;/);
    }
    expect(strip.load(join(src, "settings/web/CanvasAddress.tsx"))).toBeNull();
    // Only the internal dev server has it.
    const serve = await config({ command: "serve", mode: "development" });
    expect(serve.define.__INTERNAL_OKTA__).toBe("true");
  } finally {
    for (const [key, name] of [
      ["okta", "OCULUS_INTERNAL_OKTA"],
      ["bundle", "OCULUS_INTERNAL_BUNDLE"],
      ["ci", "CI"],
    ]) {
      if (saved[key] === undefined) delete process.env[name];
      else process.env[name] = saved[key];
    }
  }
});

/** Every file under `dir`. */
function filesUnder(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

// The frontend `bun run build` made: none of the Okta automated sign-in's
// text or commands (`vite.config.ts`). CI runs this again once it has built.
const dist = join(app, "dist");
test.skipIf(!existsSync(join(dist, "index.html")))(
  "the built frontend carries no Okta automated sign-in",
  () => {
    const banned = [
      "okta_sign_in",
      "okta_save_credentials",
      "okta_credential_status",
      "okta_clear_credentials",
      "Never sign in again",
      "Authenticator setup key",
      "otpauth://",
      "Sign in without the browser",
      "Signs in through Okta",
      "Okta Verify",
      "/enduser/settings",
      "totpSecret",
      "/idp/idx/",
      "okta_save",
      "okta_forget",
      "okta_status",
      "okta_resume",
      "ensure_signed_in",
    ];
    for (const file of filesUnder(dist)) {
      if (!/\.(js|mjs|html|css|json|map)$/.test(file)) continue;
      const text = readFileSync(file, "utf8");
      for (const word of banned) expect(text.includes(word), `${word} in ${file}`).toBe(false);
    }
  },
);

test("the bundle is signed hardened, with library validation on", () => {
  const mac = base.bundle.macOS;
  expect(mac.signingIdentity).toBe("-");
  expect(mac.hardenedRuntime).toBe(true);
  // Tauri would put entitlements on every sidecar; library validation needs
  // none, and keyd's helper is signed by its own build.
  expect(mac.entitlements).toBeUndefined();
});

test("the bundled helper takes a Developer ID only when APPLE_SIGNING_IDENTITY names one", () => {
  const id = "Developer ID Application: Example (ABCDE12345)";
  for (const env of [{}, { APPLE_SIGNING_IDENTITY: "" }, { APPLE_SIGNING_IDENTITY: "-" }]) {
    // Reproducible ad-hoc: no timestamp, and the identifier fixed by -i.
    expect(signingIdentity("bundle", env)).toBeNull();
    expect(codesignArgs("bundle", "H.app", env)).toEqual(
      ["-s", "-", "-f", "--options", "runtime", "-i", KEYD_IDENTIFIER, "H.app"],
    );
    expect(verifyArgs("bundle", "H.app", env)).toEqual(["--verify", "--strict", "H.app"]);
  }
  const env = { APPLE_SIGNING_IDENTITY: id };
  expect(signingIdentity("bundle", env)).toBe(id);
  expect(codesignArgs("bundle", "H.app", env)).toEqual(
    ["-s", id, "-f", "--options", "runtime", "--timestamp", "-i", KEYD_IDENTIFIER, "H.app"],
  );
  expect(verifyArgs("bundle", "H.app", env)).toEqual(
    ["--verify", "--strict", `-R=anchor apple generic and identifier "${KEYD_IDENTIFIER}"`, "H.app"],
  );
  // The dev keyd stays ad-hoc whatever the environment names.
  expect(signingIdentity("dev", env)).toBeNull();
  expect(codesignArgs("dev", "H.app", env)).not.toContain(id);
  expect(codesignArgs("dev", "H.app", env)).not.toContain("--timestamp");
});

test("no default or release build carries Tauri's devtools", () => {
  const manifest = readFileSync(join(rust, "Cargo.toml"), "utf8");
  const tauriDep = manifest.split("\n").find((line) => line.startsWith("tauri = "));
  expect(tauriDep).toBeDefined();
  expect(tauriDep).not.toContain("devtools");
  // The app's own `devtools` feature is opt-in: nothing turns it on by default.
  expect(manifest).toContain('devtools = ["tauri/devtools"]');
  expect(manifest).not.toMatch(/^default\s*=.*devtools/m);
  for (const crate of readdirSync(join(rust, "crates"))) {
    const text = readFileSync(join(rust, "crates", crate, "Cargo.toml"), "utf8");
    expect(text, crate).not.toContain("devtools");
  }
  const workflow = readFileSync(join(app, "..", ".github", "workflows", "release.yml"), "utf8");
  expect(workflow).not.toContain("devtools");
  expect(before).not.toContain("devtools");
});

const SIGNING_SECRETS = [
  "APPLE_CERTIFICATE",
  "APPLE_CERTIFICATE_PASSWORD",
  "APPLE_SIGNING_IDENTITY",
  "APPLE_API_ISSUER",
  "APPLE_API_KEY",
  "APPLE_API_PRIVATE_KEY",
];

test("a macOS release signs with a Developer ID from a temporary keychain and notarises", () => {
  expect(release.on.workflow_dispatch.inputs.allow_unsigned).toMatchObject({ type: "boolean", default: false });
  const job = release.jobs.bundle;
  // No identity is fixed for the job: the secrets check sets it.
  expect(job.env.APPLE_SIGNING_IDENTITY).toBeUndefined();
  const steps = job.steps;
  const named = (name) => {
    const step = steps.find((s) => s.name === name);
    expect(step, name).toBeDefined();
    return step;
  };
  const at = (step) => steps.indexOf(step);

  const check = named("Check the Apple signing secrets");
  for (const secret of SIGNING_SECRETS) {
    expect(check.env[secret]).toBe(`\${{ secrets.${secret} }}`);
    expect(check.run).toContain(secret);
  }
  expect(check.env.ALLOW_UNSIGNED).toBe("${{ inputs.allow_unsigned }}");
  expect(check.run).toContain("APPLE_SIGNING_IDENTITY=-");
  // A complete set whose identity is "-" would sign ad-hoc: refused.
  expect(check.run).toContain('if [ "$APPLE_SIGNING_IDENTITY" = "-" ]; then');

  const signed = "steps.apple.outputs.signed == 'true'";
  const keychain = named("Import the Developer ID certificate into a temporary keychain");
  expect(keychain.if).toBe(signed);
  for (const want of ["umask 077", "create-keychain", "base64 --decode", "-T /usr/bin/codesign", "set-key-partition-list"]) {
    expect(keychain.run).toContain(want);
  }
  // The search list is read into an array, never word-split.
  expect(keychain.run).toContain('security list-keychains -d user -s "${keychains[@]}"');
  expect(keychain.run).not.toContain("$(security list-keychains");
  const apiKey = named("Write the App Store Connect API key");
  expect(apiKey.if).toBe(signed);
  expect(apiKey.run).toContain("umask 077");
  // Tauri reads the key's path, not its contents.
  for (const name of ["APPLE_API_KEY=", "APPLE_API_ISSUER=", "APPLE_API_KEY_PATH="]) expect(apiKey.run).toContain(name);

  // stage-keyd runs inside tauri-action's beforeBuildCommand, after the
  // identity and the keychain exist. Tauri never imports the certificate
  // itself, and only builds: nothing is published before it is verified.
  const build = named("Build the macOS bundle");
  expect(build.uses).toStartWith("tauri-apps/tauri-action@");
  expect(at(build)).toBeGreaterThan(at(keychain));
  expect(at(build)).toBeGreaterThan(at(apiKey));
  expect(build.env ?? {}).toEqual({});
  for (const publishes of ["tagName", "releaseId", "releaseName", "uploadWorkflowArtifacts"]) {
    expect(build.with[publishes], publishes).toBeUndefined();
  }

  const verify = named("Verify the app's signature");
  expect(verify.run).toContain("codesign --verify --strict --deep");
  const dmg = named("Notarise, staple and verify the .dmg");
  expect(dmg.if).toBe(signed);
  expect(at(dmg)).toBeGreaterThan(at(verify));
  for (const want of [
    'spctl --assess --type execute --verbose=2 "$app"',
    'xcrun stapler validate "$app"',
    "notarytool submit",
    'xcrun stapler staple "$dmg"',
    'xcrun stapler validate "$dmg"',
  ]) {
    expect(dmg.run).toContain(want);
  }
  // Bundles are found by glob, never by parsing `ls`.
  for (const step of [verify, dmg]) expect(step.run).not.toMatch(/\$\(ls\b/);

  // Only verified files leave the runner, as the artifact or the release.
  const artifact = named("Retain the macOS bundle");
  const attach = named("Attach the macOS bundle to the draft release");
  for (const step of [artifact, attach]) {
    expect(at(step)).toBeGreaterThan(at(dmg));
    expect(step.if).toBeUndefined();
  }
  expect(attach.run).toContain("--draft --prerelease");
  expect(attach.run).toContain("--clobber");
  const uploads = steps.filter((s) => s.uses?.startsWith("actions/upload-artifact@") || /gh release (create|upload)/.test(s.run ?? ""));
  expect(uploads).toEqual([artifact, attach]);

  const cleanup = named("Remove the signing keychain and API key");
  expect(cleanup.if).toBe("always()");
  expect(cleanup.run).toContain("delete-keychain");
  expect(at(cleanup)).toBe(steps.length - 1);
});

test("release packaging runs the complete beforeBuildCommand on both platforms", () => {
  for (const name of ["bundle", "windows"]) {
    const build = release.jobs[name].steps.find((step) => step.uses?.startsWith("tauri-apps/tauri-action@"));
    expect(build, name).toBeDefined();
    expect(build.with.projectPath).toBe("app");
    expect(build.with.args ?? "").not.toContain("beforeBuildCommand");
  }
});

test("every licence and notice a bundle lists as a resource exists", () => {
  const windows = json(join(rust, "tauri.windows.conf.json"));
  for (const conf of [macos, windows]) {
    const resources = Object.keys(conf.bundle.resources);
    expect(resources).toContain("../../LICENSE");
    expect(resources).toContain("../../THIRD-PARTY-NOTICES.txt");
    expect(resources).toContain("ffmpeg-notices/FFMPEG-LICENSE.txt");
    for (const source of resources) expect(existsSync(join(rust, source)), source).toBe(true);
  }
});
