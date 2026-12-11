// Building, signing and installing oculus-keyd, shared by `build-keyd.mjs` (the
// dev build), `stage-keyd.mjs` (the bundle's) and the dev preflight. The build
// step for this OS is the only OS-specific part (docs/development.md); an OS
// without one builds nothing.
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, realpathSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { app, buildCli, cliPath, helperProgram, internalBundle, internalOkta, keydHelperApp } from "./runtime.mjs";

export const log = (msg) => console.log(`[keyd] ${msg}`);

export const crate = realpathSync(join(app, "keyd"));

/** keyd's signing identifier: the helper's bundle identifier and launchd's label. */
export const KEYD_IDENTIFIER = "com.tchan.oculus.keyd";

// The helper app's Info.plist and icon. keyd's build.rs hashes both into its
// source hash, since both are sealed into the signature.
const helperPlist = join(crate, "bundle", "Info.plist");
const helperIcon = join(app, "src-tauri", "icons", "icon.icns");

/**
 * The two builds differ only in the `dev` feature, which admits any same-user
 * caller. A bundled release must not have it (keyd/Cargo.toml), and each signs
 * into its own directory so neither replaces the other's output.
 */
export const variants = {
  dev: { features: ["dev"], signedDir: join(crate, "target", "signed") },
  bundle: { features: [], signedDir: join(crate, "target", "bundle") },
};

/** A variant's cargo features: `dev` adds `internal-okta` for `dev:internal`;
 *  `bundle` adds it only for an ad-hoc local `build:internal` bundle. */
export function featuresOf(variant, env = process.env) {
  const { features } = variants[variant];
  const okta = variant === "dev" ? internalOkta() : internalBundle(env);
  return okta ? [...features, "internal-okta"] : features;
}

/**
 * The identity the `bundle` variant signs with: `APPLE_SIGNING_IDENTITY`,
 * the variable Tauri signs the app with, when it names a certificate; null
 * for an ad-hoc signature (unset or `-`). The dev build is always ad-hoc.
 */
export function signingIdentity(variant, env = process.env) {
  const identity = env.APPLE_SIGNING_IDENTITY;
  return variant === "bundle" && identity && identity !== "-" ? identity : null;
}

/**
 * `codesign` arguments for the helper at `path`. Ad-hoc is reproducible: no
 * timestamp, and `-i` keeps the cdhash independent of the directory's name. A
 * Developer ID signature adds the secure timestamp notarisation requires.
 * Both carry the hardened runtime and keyd's identifier, which the app's
 * check of keyd requires (docs/architecture.md).
 */
export function codesignArgs(variant, path, env = process.env) {
  const identity = signingIdentity(variant, env);
  return identity
    ? ["-s", identity, "-f", "--options", "runtime", "--timestamp", "-i", KEYD_IDENTIFIER, path]
    : ["-s", "-", "-f", "--options", "runtime", "-i", KEYD_IDENTIFIER, path];
}

/** `codesign --verify` arguments for the signed helper at `path`: strict, and
 *  under a Developer ID also Apple-anchored with keyd's identifier. */
export function verifyArgs(variant, path, env = process.env) {
  const anchored = signingIdentity(variant, env)
    ? [`-R=anchor apple generic and identifier "${KEYD_IDENTIFIER}"`]
    : [];
  return ["--verify", "--strict", ...anchored, path];
}

/** `cargo build` arguments for a variant; `rustflags` is the `--config` value. */
export function cargoArgs(variant, rustflags, env = process.env) {
  const features = featuresOf(variant, env);
  return [
    "build", "--release", "--locked",
    ...(features.length ? ["--features", features.join(",")] : []),
    "--config", rustflags,
  ];
}

// macOS: a reproducible build, so the same source gives the same bytes from
// any checkout and the signed cdhash the keychain trusts only changes when
// keyd's source does; then a signature with the hardened runtime, ad-hoc
// unless a release names a Developer ID (`codesignArgs`).
function buildForMacos(variant, signedDir) {
  const home = homedir();
  const cargoHome = process.env.CARGO_HOME ?? join(home, ".cargo");
  const rustupHome = process.env.RUSTUP_HOME ?? join(home, ".rustup");

  // Path-dependent half of the reproducible flags; keyd/.cargo/config.toml has
  // the rest. Cargo joins a --config array onto the config file's, and reads
  // that file only when run from the crate, hence the cwd.
  const remaps = [[crate, "/keyd"], [cargoHome, "/cargo"], [rustupHome, "/rustup"]]
    .filter(([from]) => existsSync(from))
    .map(([from, to]) => `--remap-path-prefix=${realpathSync(from)}=${to}`);
  const rustflags = `build.rustflags=[${remaps.map((f) => JSON.stringify(f)).join(", ")}]`;

  const built = join(crate, "target", "release", "oculus-keyd");
  rmSync(built, { force: true });
  execFileSync("cargo", cargoArgs(variant, rustflags), { cwd: crate, stdio: "inherit" });
  if (!existsSync(built)) throw new Error(`cargo reported success but ${built} is not there`);

  // keyd runs as a helper app so macOS names it "Oculus Helper", with the
  // app's icon. Lay out and sign a fresh copy, then rename it into place:
  // re-signing a file that has already run leaves the kernel's cached
  // signature stale. Signing the bundle binds its Info.plist and seals the
  // icon; `-i` keeps the cdhash independent of the directory's name, and every
  // input is a checked-in or reproducibly built file, so the same source
  // gives the same cdhash.
  const signed = join(signedDir, keydHelperApp);
  const partial = join(signedDir, `.${keydHelperApp}.${process.pid}.part`);
  mkdirSync(signedDir, { recursive: true });
  rmSync(partial, { recursive: true, force: true });
  try {
    mkdirSync(join(partial, "Contents", "MacOS"), { recursive: true });
    mkdirSync(join(partial, "Contents", "Resources"), { recursive: true });
    copyFileSync(helperPlist, join(partial, "Contents", "Info.plist"));
    copyFileSync(helperIcon, join(partial, "Contents", "Resources", "icon.icns"));
    copyFileSync(built, helperProgram(partial));
    chmodSync(helperProgram(partial), 0o755);
    // codesign refuses extended attributes (Finder info, provenance) as detritus.
    execFileSync("xattr", ["-cr", partial]);
    execFileSync("codesign", codesignArgs(variant, partial), { stdio: "inherit" });
    rmSync(signed, { recursive: true, force: true });
    renameSync(partial, signed);
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
  return signed;
}

// Each adapter's build step, by `process.platform`.
function buildForWindows(variant, signedDir) {
  const built = join(crate, "target", "release", "oculus-keyd.exe");
  rmSync(built, { force: true });
  const features = featuresOf(variant);
  const args = ["build", "--release", "--locked", ...(features.length ? ["--features", features.join(",")] : [])];
  execFileSync("cargo", args, { cwd: crate, stdio: "inherit", windowsHide: true });
  if (!existsSync(built)) throw new Error(`cargo reported success but ${built} is not there`);
  mkdirSync(signedDir, { recursive: true });
  copyFileSync(built, join(signedDir, "oculus-keyd.exe"));
  return signedDir;
}
const buildSteps = { darwin: buildForMacos, win32: buildForWindows };

export const hasAdapter = () => process.platform in buildSteps;

/**
 * Build and sign keyd for `variant` ("dev" or "bundle"), returning the signed
 * helper app, the keyd inside it and its source hash, or null on an OS with no
 * adapter. `signedDir` overrides where the signed helper lands.
 */
export function buildKeyd(variant, signedDir = variants[variant].signedDir) {
  const step = buildSteps[process.platform];
  if (!step) {
    log(`oculus-keyd has no adapter for ${process.platform} — nothing built`);
    return null;
  }
  const helper = step(variant, signedDir);
  const binary = helperProgram(helper);
  const hash = execFileSync(binary, ["source-hash"], { encoding: "utf8" }).trim();
  log(`built ${helper} (${variant}, source ${hash.slice(0, 12)})`);
  return { helper, binary, hash };
}

/**
 * Whether this checkout is the main one, not a worktree. Every checkout
 * shares the one data folder, so what changes it for good (keyd's
 * registration, the move of the app's files into `.oculus/`) is the main
 * checkout's alone.
 */
export function isMainCheckout() {
  const git = (...args) =>
    execFileSync("git", ["rev-parse", "--path-format=absolute", ...args], {
      cwd: app,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  try {
    return realpathSync(git("--git-dir")) === realpathSync(git("--git-common-dir"));
  } catch {
    // No git, or not a checkout.
    return false;
  }
}

/**
 * Install the helper app `helper` when the checkout is the main one and its
 * source changed. A worktree's build must never take over the registration
 * the running app depends on.
 */
export function installFromMainCheckout(helper) {
  if (process.platform === "win32") {
    // Only the GUI may start the broker, outside an agent's sandbox. Stage a
    // debug sibling instead of asking the CLI to activate it.
    const debugDir = join(app, "src-tauri", "target", "debug");
    mkdirSync(debugDir, { recursive: true });
    copyFileSync(helperProgram(helper), join(debugDir, "oculus-keyd.exe"));
    log("staged dev keyd beside the app; Oculus starts it");
    return;
  }
  if (!isMainCheckout()) {
    log(`not the main checkout — not installed (by hand: oculus keyd install --from "${helper}")`);
    return;
  }

  // The CLI compares the installed stamp and registration with this build, so
  // an unchanged source installs nothing.
  const cli = process.env.OCULUS_BIN ?? cliPath("debug");
  if (!existsSync(cli)) buildCli("debug");
  // Every command first moves a library's own files into `.oculus/`, which a
  // build from a checkout does only when told to (docs/library-move.md).
  execFileSync(cli, ["keyd", "install", "--if-changed", "--from", helper], {
    stdio: "inherit",
    env: { ...process.env, OCULUS_STATE_MOVE: "1" },
  });
}
