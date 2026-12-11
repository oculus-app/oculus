#!/usr/bin/env bun
import { spawn, type ChildProcess } from "node:child_process";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import {
  computeDigest,
  diffDigests,
  digestHash,
  formatDiff,
  hasDiff,
  readGolden,
  writeGolden,
  type LibraryDigest,
} from "./digest";
import { keydSocketPath, seedKeyd, waitForKeyd, type KeydSite } from "./keyd-client";
import { loadRecording, type LoadedRecording } from "./replay/loader";
import { startReplayServers, type ReplayOptions, type ReplayStats } from "./replay/server";
import { endpointPattern, parseTrace, percentile, summarise, type Summary } from "./summarise";

interface BenchArgs {
  traceDir: string;
  oculusBin: string;
  keydBin: string;
  runs: number;
  latency: "real" | "none";
  scale: number;
  connectMs: number;
  keydOverheadMs: number;
  bandwidthMbps: number;
  canvasLimit: boolean;
  edLimit: boolean;
  allowUnrecorded: boolean;
  outDir: string;
  goldenPath: string | null;
  writeGoldenPath: string | null;
  keepScratch: boolean;
}

interface RunOutcome {
  runIndex: number;
  wallMs: number;
  summary: Summary;
  stats: ReplayStats;
  digest: LibraryDigest;
  digestSha: string;
  nonLoopbackDirect: string[];
  failedReasons: string[];
}

const SCRATCH_ROOT = "/tmp/ocb";
const TEST_MASTER_KEY_HEX = "01".repeat(32);
const activeChildren = new Set<ChildProcess>();

function usage(): never {
  console.error(
    [
      "usage: bun app/scripts/sync-bench/bench.ts \\",
      "  --trace <recording dir> --oculus <path to oculus> --keyd <path to debug oculus-keyd> \\",
      "  [--runs N] [--latency real|none] [--scale f] \\",
      "  [--connect-ms ms] [--keyd-overhead-ms ms] [--bandwidth-mbps mbps] \\",
      "  [--canvas-limit on|off] [--ed-limit on|off] [--allow-unrecorded] \\",
      "  [--out <dir>] [--golden <file>] [--write-golden <file>] [--keep-scratch]",
    ].join("\n"),
  );
  process.exit(1);
}

function parseOnOff(flag: string, value: string | undefined): boolean {
  if (value === "on") return true;
  if (value === "off") return false;
  throw new Error(`${flag} expects "on" or "off", got ${String(value)}`);
}

function parseNumber(flag: string, value: string | undefined): number {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new Error(`${flag} expects a number, got ${String(value)}`);
  }
  return num;
}

function parseArgs(argv: string[]): BenchArgs {
  let traceDir = "";
  let oculusBin = "";
  let keydBin = "";
  let runs = 1;
  let latency: "real" | "none" = "real";
  let scale = 1;
  let connectMs = 50;
  let keydOverheadMs = 2;
  let bandwidthMbps = 240;
  let canvasLimitOpt: boolean | null = null;
  let edLimitOpt: boolean | null = null;
  let allowUnrecorded = false;
  let outDir = "";
  let goldenPath: string | null = null;
  let writeGoldenPath: string | null = null;
  let keepScratch = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--trace":
        traceDir = argv[++i] ?? "";
        break;
      case "--oculus":
        oculusBin = argv[++i] ?? "";
        break;
      case "--keyd":
        keydBin = argv[++i] ?? "";
        break;
      case "--runs":
        runs = Math.max(1, Math.floor(parseNumber("--runs", argv[++i])));
        break;
      case "--latency": {
        const v = argv[++i];
        if (v !== "real" && v !== "none") {
          throw new Error(`--latency expects "real" or "none", got ${String(v)}`);
        }
        latency = v;
        break;
      }
      case "--scale":
        scale = parseNumber("--scale", argv[++i]);
        break;
      case "--connect-ms":
        connectMs = parseNumber("--connect-ms", argv[++i]);
        break;
      case "--keyd-overhead-ms":
        keydOverheadMs = parseNumber("--keyd-overhead-ms", argv[++i]);
        break;
      case "--bandwidth-mbps":
        bandwidthMbps = parseNumber("--bandwidth-mbps", argv[++i]);
        break;
      case "--canvas-limit":
        canvasLimitOpt = parseOnOff("--canvas-limit", argv[++i]);
        break;
      case "--ed-limit":
        edLimitOpt = parseOnOff("--ed-limit", argv[++i]);
        break;
      case "--allow-unrecorded":
        allowUnrecorded = true;
        break;
      case "--out":
        outDir = argv[++i] ?? "";
        break;
      case "--golden":
        goldenPath = argv[++i] ?? null;
        break;
      case "--write-golden":
        writeGoldenPath = argv[++i] ?? null;
        break;
      case "--keep-scratch":
        keepScratch = true;
        break;
      case "--help":
      case "-h":
        usage();
        break;
      default:
        throw new Error(`unknown argument: ${arg}`);
    }
  }

  if (!traceDir || !oculusBin || !keydBin) {
    usage();
  }

  const resolvedOculus = resolve(oculusBin);
  const resolvedKeyd = resolve(keydBin);
  if (basename(resolvedOculus) !== "oculus") {
    throw new Error(`--oculus binary file name must be "oculus", got ${basename(resolvedOculus)}`);
  }
  if (!existsSync(resolvedOculus)) {
    throw new Error(`--oculus binary not found: ${resolvedOculus}`);
  }
  if (!existsSync(resolvedKeyd)) {
    throw new Error(`--keyd binary not found: ${resolvedKeyd}`);
  }

  // Rate limits default on under real latency, and off under --latency none unless requested.
  const defaultLimit = latency === "real";
  return {
    traceDir: resolve(traceDir),
    oculusBin: resolvedOculus,
    keydBin: resolvedKeyd,
    runs,
    latency,
    scale,
    connectMs,
    keydOverheadMs,
    bandwidthMbps,
    canvasLimit: canvasLimitOpt ?? defaultLimit,
    edLimit: edLimitOpt ?? defaultLimit,
    allowUnrecorded,
    outDir: resolve(outDir || join(SCRATCH_ROOT, `out-${Date.now()}`)),
    goldenPath: goldenPath ? resolve(goldenPath) : null,
    writeGoldenPath: writeGoldenPath ? resolve(writeGoldenPath) : null,
    keepScratch,
  };
}

async function stopChild(child: ChildProcess | null): Promise<void> {
  if (!child) return;
  activeChildren.delete(child);
  if (child.exitCode !== null || child.signalCode !== null) return;

  await new Promise<void>((resolveStop) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(killTimer);
      resolveStop();
    };
    child.once("exit", finish);
    const killTimer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
      finish();
    }, 2000);
    try {
      child.kill("SIGTERM");
    } catch {
      finish();
    }
  });
}

function killAllActiveSync(): void {
  for (const child of activeChildren) {
    try {
      child.kill("SIGKILL");
    } catch {
      // Ignore already exited children.
    }
  }
  activeChildren.clear();
}

function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  } catch {
    return false;
  }
}

function fmtSec(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

function fmtBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function tailFile(path: string, maxLines = 30): string {
  if (!existsSync(path)) return "";
  const lines = readFileSync(path, "utf8").split("\n");
  return lines.slice(-maxLines).join("\n").trim();
}

async function runSingle(
  args: BenchArgs,
  recording: LoadedRecording,
  runIndex: number,
  expectedGolden: LibraryDigest | null,
): Promise<RunOutcome> {
  mkdirSync(SCRATCH_ROOT, { recursive: true });
  const runOutDir = join(args.outDir, `run-${runIndex}`);
  const traceOutDir = join(runOutDir, "trace");
  mkdirSync(traceOutDir, { recursive: true });

  // Short scratch HOME keeps the unix socket path well below macOS's 104-byte limit.
  const scratchHome = join(SCRATCH_ROOT, `h${process.pid}-${runIndex}`);
  rmSync(scratchHome, { recursive: true, force: true });
  const dataDir = join(scratchHome, "Library", "Application Support", "com.tchan.oculus");
  const stateDir = join(dataDir, ".oculus");
  mkdirSync(stateDir, { recursive: true });

  const site: KeydSite = {
    canvas: recording.canvasOrigin,
    login_path: "/login",
    sso: null,
    ed: recording.edOrigin,
  };

  const institutionProfile = {
    canvas: recording.canvasOrigin,
    login_path: "/login",
    idp: "other",
    sso_host: null,
    echo360_tool: null,
    ed_api: `${recording.edOrigin}/api`,
    ed_region: null,
    exclude_code_prefixes: [],
    echo360_intro_words: [],
  };
  writeFileSync(
    join(stateDir, "institution.json"),
    `${JSON.stringify(institutionProfile, null, 2)}\n`,
    "utf8",
  );

  const replayOpts: ReplayOptions = {
    latency: args.latency,
    scale: args.scale,
    connectMs: args.connectMs,
    keydOverheadMs: args.keydOverheadMs,
    bandwidthMbps: args.bandwidthMbps,
    canvasLimit: args.canvasLimit,
    edLimit: args.edLimit,
  };

  const servers = await startReplayServers(recording, replayOpts);
  let keydProc: ChildProcess | null = null;
  let cliProc: ChildProcess | null = null;
  const keydLogPath = join(runOutDir, "keyd.log");
  const cliLogPath = join(runOutDir, "cli.log");

  try {
    const socketPath = keydSocketPath(dataDir);
    const keydLog = createWriteStream(keydLogPath);
    keydProc = spawn(args.keydBin, ["serve-local", socketPath], {
      env: {
        HOME: scratchHome,
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        OCULUS_KEYD_DATA_DIR: dataDir,
        OCULUS_KEYD_TEST_KEY: TEST_MASTER_KEY_HEX,
        OCULUS_KEYD_TEST_ROLE: "cli",
        OCULUS_KEYD_IDLE_SECS: "3600",
        OCULUS_KEYD_CANVAS_ORIGIN: servers.origins.canvas,
        OCULUS_KEYD_ED_ORIGIN: servers.origins.ed,
        OCULUS_KEYD_SSO_ORIGIN: servers.origins.guard,
        OCULUS_KEYD_VOYAGE_ORIGIN: servers.origins.guard,
        OCULUS_KEYD_MINERU_ORIGIN: servers.origins.guard,
        OCULUS_KEYD_GROQ_ORIGIN: servers.origins.guard,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    activeChildren.add(keydProc);
    keydProc.stdout?.pipe(keydLog);
    keydProc.stderr?.pipe(keydLog);

    await waitForKeyd(
      socketPath,
      () => keydProc !== null && keydProc.exitCode === null && keydProc.signalCode === null,
    );
    await seedKeyd(socketPath, site);

    const cliLog = createWriteStream(cliLogPath);
    const cliEnv: Record<string, string> = {
      HOME: scratchHome,
      PATH: process.env.PATH ?? "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin",
      OCULUS_SYNC_TRACE: traceOutDir,
    };
    if (process.env.OCULUS_SOFFICE) {
      cliEnv.OCULUS_SOFFICE = process.env.OCULUS_SOFFICE;
    }

    const started = performance.now();
    cliProc = spawn(args.oculusBin, ["run", "--no-parse"], {
      env: cliEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    activeChildren.add(cliProc);
    cliProc.stdout?.pipe(cliLog);
    cliProc.stderr?.pipe(cliLog);

    const cliExitCode = await new Promise<number>((resolveExit, rejectExit) => {
      cliProc!.once("error", rejectExit);
      cliProc!.once("exit", (code, sig) => {
        if (sig) resolveExit(128);
        else resolveExit(code ?? 1);
      });
    });
    const wallMs = performance.now() - started;
    activeChildren.delete(cliProc);
    cliProc = null;
    await new Promise<void>((r) => cliLog.end(r));

    const stats = servers.stats();
    await stopChild(keydProc);
    keydProc = null;
    await new Promise<void>((r) => keydLog.end(r));

    const traceFile = join(traceOutDir, "trace.ndjson");
    if (!existsSync(traceFile)) {
      throw new Error(
        `oculus produced no trace at ${traceFile} (exit=${cliExitCode}).\nCLI tail:\n${tailFile(cliLogPath)}\nkeyd tail:\n${tailFile(keydLogPath)}`,
      );
    }

    const events = parseTrace(readFileSync(traceFile, "utf8"));
    const summary = summarise(events);

    const nonLoopbackDirect: string[] = [];
    for (const ev of events) {
      if (ev.kind === "req" && (ev.route === "direct" || ev.route === "ed-direct")) {
        if (!isLoopbackUrl(ev.url)) {
          nonLoopbackDirect.push(endpointPattern(ev.method, ev.url));
        }
      }
    }

    const digest = computeDigest(dataDir);
    const digestSha = digestHash(digest);
    writeGolden(join(runOutDir, "digest.json"), digest);

    const failedReasons: string[] = [];
    if (cliExitCode !== 0) {
      failedReasons.push(`oculus exited with code ${cliExitCode}`);
    }
    if (stats.guardHits > 0) {
      failedReasons.push(
        `blocked origin guard hit ${stats.guardHits}x: ${[...new Set(stats.guardPatterns)].join(", ")}`,
      );
    }
    if (nonLoopbackDirect.length > 0) {
      failedReasons.push(
        `non-loopback direct request(s) detected (${nonLoopbackDirect.length}): ${[...new Set(nonLoopbackDirect)].join(", ")}`,
      );
    }
    if (stats.unmatched.length > 0 && !args.allowUnrecorded) {
      const patterns = [...new Set(stats.unmatched.map((u) => `[${u.service}] ${u.pattern}`))];
      failedReasons.push(
        `${stats.unmatched.length} unrecorded request(s): ${patterns.join("; ")}`,
      );
    }
    if (expectedGolden) {
      const diff = diffDigests(expectedGolden, digest);
      if (hasDiff(diff)) {
        failedReasons.push(`digest mismatch against golden:\n${formatDiff(diff)}`);
      }
    }

    if (cliExitCode !== 0) {
      console.error(`--- Run ${runIndex} CLI log tail ---\n${tailFile(cliLogPath)}`);
      console.error(`--- Run ${runIndex} keyd log tail ---\n${tailFile(keydLogPath)}`);
    }

    return {
      runIndex,
      wallMs,
      summary,
      stats,
      digest,
      digestSha,
      nonLoopbackDirect,
      failedReasons,
    };
  } finally {
    await stopChild(cliProc);
    await stopChild(keydProc);
    await servers.close();
    if (!args.keepScratch) {
      rmSync(scratchHome, { recursive: true, force: true });
    }
  }
}

function printRunReport(outcome: RunOutcome): void {
  const { summary: s, stats: st } = outcome;
  console.log(`\n=== Run ${outcome.runIndex} ===`);
  console.log(
    `Wall time: ${fmtSec(outcome.wallMs)} (trace: ${fmtSec(s.wall_ms)}, ${s.total_reqs} reqs, ${s.reqs_per_sec.toFixed(2)} req/s)`,
  );

  console.log("Requests by route (trace):");
  for (const [route, r] of Object.entries(s.routes).sort((a, b) => b[1].total_ms - a[1].total_ms)) {
    console.log(
      `  ${route.padEnd(12)} ${String(r.count).padStart(5)} reqs  ${fmtSec(r.total_ms).padStart(8)}  ${fmtBytes(r.bytes).padStart(10)}`,
    );
  }

  console.log("Replay servers:");
  console.log(
    `  canvas: ${st.canvasRequests} reqs, throttled=${st.canvasThrottled}, min_remaining=${st.canvasMinRemaining !== null ? st.canvasMinRemaining.toFixed(2) : "n/a"}`,
  );
  console.log(
    `  direct: ${st.directRequests} reqs (new_conns=${st.directNewConnections}, reused=${st.directReusedRequests})`,
  );
  console.log(
    `  ed:     ${st.edRequests} reqs, throttled_429=${st.edThrottled}, workspaces_skipped=${st.edWorkspaceSkipped}`,
  );
  console.log(
    `  guard:  ${st.guardHits} hits | non-loopback direct: ${outcome.nonLoopbackDirect.length} | unmatched: ${st.unmatched.length}`,
  );
  if (st.unmatched.length > 0) {
    const counts = new Map<string, number>();
    for (const u of st.unmatched) {
      const k = `[${u.service}] ${u.pattern}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    for (const [pat, n] of counts.entries()) {
      console.log(`    unmatched ${String(n).padStart(3)}x  ${pat}`);
    }
  }

  console.log("Phases:");
  for (const [name, t] of Object.entries(s.phases).sort((a, b) => b[1].total_ms - a[1].total_ms)) {
    const pct = s.wall_ms > 0 ? ((t.total_ms / s.wall_ms) * 100).toFixed(1) : "0.0";
    console.log(
      `  ${name.padEnd(20)} ${fmtSec(t.total_ms).padStart(8)} (${String(t.count).padStart(3)}x, ${pct}%)`,
    );
  }

  console.log("Work spans:");
  for (const [name, t] of Object.entries(s.work_spans)) {
    if (t.count === 0) continue;
    const pct = s.wall_ms > 0 ? ((t.total_ms / s.wall_ms) * 100).toFixed(1) : "0.0";
    console.log(
      `  ${name.padEnd(20)} ${String(t.count).padStart(5)}x  ${fmtSec(t.total_ms).padStart(8)} (${pct}%)`,
    );
  }

  const fileCount = Object.keys(outcome.digest.files).length;
  const manifestCount = Object.keys(outcome.digest.fileManifest).length;
  console.log(
    `Digest: ${outcome.digestSha.slice(0, 16)} (${fileCount} files, ${manifestCount} manifest entries)`,
  );
}

async function main(): Promise<void> {
  process.on("SIGINT", () => {
    killAllActiveSync();
    process.exit(130);
  });
  process.on("SIGTERM", () => {
    killAllActiveSync();
    process.exit(143);
  });

  const args = parseArgs(process.argv.slice(2));
  const recording = loadRecording(args.traceDir);
  mkdirSync(args.outDir, { recursive: true });

  console.log(
    `Loaded recording: canvas=${recording.counts.canvas} direct=${recording.counts.direct} ed=${recording.counts.ed} (skipped ${recording.counts.edSkipped429} recorded 429s)`,
  );
  console.log(
    `Config: runs=${args.runs} latency=${args.latency} scale=${args.scale} connect=${args.connectMs}ms keyd-overhead=${args.keydOverheadMs}ms bw=${args.bandwidthMbps}Mbps canvas-limit=${args.canvasLimit ? "on" : "off"} ed-limit=${args.edLimit ? "on" : "off"}`,
  );
  console.log(`Output: ${args.outDir}`);

  const golden = args.goldenPath ? readGolden(args.goldenPath) : null;
  const outcomes: RunOutcome[] = [];
  let anyFailed = false;

  for (let i = 1; i <= args.runs; i++) {
    const outcome = await runSingle(args, recording, i, golden);
    outcomes.push(outcome);
    printRunReport(outcome);

    if (outcome.failedReasons.length > 0) {
      anyFailed = true;
      for (const reason of outcome.failedReasons) {
        console.error(`FAIL (run ${i}): ${reason}`);
      }
    }
  }

  if (args.runs > 1) {
    const walls = outcomes.map((o) => o.wallMs).sort((a, b) => a - b);
    const med = percentile(walls, 50);
    const min = walls[0];
    const max = walls[walls.length - 1];
    console.log(`\n=== Aggregate (${args.runs} runs) ===`);
    console.log(
      `Wall median: ${fmtSec(med)} (min=${fmtSec(min)}, max=${fmtSec(max)}, spread=${fmtSec(max - min)})`,
    );
    const first = outcomes[0];
    for (let i = 1; i < outcomes.length; i++) {
      const diff = diffDigests(first.digest, outcomes[i].digest);
      if (hasDiff(diff)) {
        anyFailed = true;
        console.error(`FAIL: run ${outcomes[i].runIndex} digest differs from run 1:`);
        console.error(formatDiff(diff));
      }
    }
    if (!anyFailed) {
      console.log(`All ${args.runs} runs produced identical digest ${first.digestSha.slice(0, 16)}.`);
    }
  }

  if (args.writeGoldenPath && !anyFailed && outcomes.length > 0) {
    writeGolden(args.writeGoldenPath, outcomes[0].digest);
    console.log(`Wrote golden digest to ${args.writeGoldenPath}`);
  }

  if (anyFailed) {
    process.exit(1);
  }
}

if (import.meta.main) {
  main().catch((err) => {
    killAllActiveSync();
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
