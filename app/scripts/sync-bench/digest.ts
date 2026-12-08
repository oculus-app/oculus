#!/usr/bin/env bun
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from "node:fs";
import { join, posix } from "node:path";

const OFFICE_EXTS = new Set([
  "pptx",
  "docx",
  "ppt",
  "doc",
  "ppsx",
  "pps",
  "odt",
  "odp",
  "rtf",
]);

const TEXT_EXTS = new Set([".md", ".json", ".txt", ".html", ".htm", ".csv"]);

const REPLAY_PORT_RE = /http:\/\/(?:127\.0\.0\.1|localhost):\d+\/__replay\//g;

export type FileDigestEntry =
  | { kind: "sha256"; sha256: string; size: number }
  | { kind: "derived-pdf"; sizeClass: string }
  | { kind: "symlink"; target: string };

export interface LibraryDigest {
  version: 1;
  files: Record<string, FileDigestEntry>;
  fileManifest: Record<string, [string, number]>;
  filePaths: Record<string, number>;
  exclusions: string[];
}

export interface DigestDiff {
  missingFiles: string[];
  extraFiles: string[];
  changedFiles: { path: string; expected: FileDigestEntry; actual: FileDigestEntry }[];
  manifestDiffs: { key: string; expected: unknown; actual: unknown }[];
  filePathDiffs: { key: string; expected: unknown; actual: unknown }[];
}

export function normalizeReplayPorts(text: string): string {
  return text.replace(REPLAY_PORT_RE, "http://127.0.0.1:0/__replay/");
}

export function isDerivedOfficePdf(relPosix: string, absPath: string): boolean {
  if (!relPosix.toLowerCase().endsWith(".pdf")) return false;
  const stemPath = absPath.slice(0, -4);
  const dot = stemPath.lastIndexOf(".");
  if (dot === -1) return false;
  const ext = stemPath.slice(dot + 1).toLowerCase();
  if (!OFFICE_EXTS.has(ext)) return false;
  return existsSync(stemPath);
}

export function sizeClassOf(bytes: number): string {
  if (bytes <= 0) return "0B";
  const power = Math.floor(Math.log2(bytes));
  const lo = 1 << power;
  const hi = (1 << (power + 1)) - 1;
  return `${lo}..${hi}`;
}

function sha256Bytes(buf: Uint8Array): string {
  return createHash("sha256").update(buf).digest("hex");
}

function isTextFile(relPosix: string): boolean {
  const lower = relPosix.toLowerCase();
  for (const ext of TEXT_EXTS) {
    if (lower.endsWith(ext)) return true;
  }
  return false;
}

function sortRecord<T>(input: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const key of Object.keys(input).sort()) {
    out[key] = input[key];
  }
  return out;
}

export function normalizeFileManifest(
  raw: Record<string, [string, number]>,
): Record<string, [string, number]> {
  const out: Record<string, [string, number]> = {};
  for (const key of Object.keys(raw).sort()) {
    const [marker, size] = raw[key];
    out[key] = [
      typeof marker === "string" ? normalizeReplayPorts(marker) : String(marker),
      Number(size),
    ];
  }
  return out;
}

export function normalizeFilePaths(
  raw: Record<string, number>,
): Record<string, number> {
  return sortRecord(raw);
}

function readJsonIfExists<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function computeDigest(dataDir: string): LibraryDigest {
  const coursesRoot = join(dataDir, "courses");
  const filesUnsorted: Record<string, FileDigestEntry> = {};

  function walk(absDir: string, relDir: string): void {
    if (!existsSync(absDir)) return;
    const entries = readdirSync(absDir).sort();
    for (const name of entries) {
      const absPath = join(absDir, name);
      const relPosix = relDir ? posix.join(relDir, name) : name;
      const st = lstatSync(absPath);
      if (st.isSymbolicLink()) {
        filesUnsorted[relPosix] = {
          kind: "symlink",
          target: readlinkSync(absPath),
        };
      } else if (st.isDirectory()) {
        walk(absPath, relPosix);
      } else if (st.isFile()) {
        if (isDerivedOfficePdf(relPosix, absPath)) {
          filesUnsorted[relPosix] = {
            kind: "derived-pdf",
            sizeClass: sizeClassOf(st.size),
          };
        } else {
          let bytes: Uint8Array = readFileSync(absPath);
          if (isTextFile(relPosix)) {
            const text = new TextDecoder().decode(bytes);
            const norm = normalizeReplayPorts(text);
            if (norm !== text) {
              bytes = new TextEncoder().encode(norm);
            }
          }
          filesUnsorted[relPosix] = {
            kind: "sha256",
            sha256: sha256Bytes(bytes),
            size: bytes.byteLength,
          };
        }
      }
    }
  }

  walk(coursesRoot, "");

  const stateDir = join(dataDir, ".oculus");
  const rawManifest = readJsonIfExists<Record<string, [string, number]>>(
    join(stateDir, "file-manifest.json"),
    {},
  );
  const rawFilePaths = readJsonIfExists<Record<string, number>>(
    join(stateDir, "file-paths.json"),
    {},
  );

  return {
    version: 1,
    files: sortRecord(filesUnsorted),
    fileManifest: normalizeFileManifest(rawManifest),
    filePaths: normalizeFilePaths(rawFilePaths),
    exclusions: [
      "LibreOffice-derived sibling PDFs (<name>.<office-ext>.pdf) are compared by existence and power-of-two size class because LibreOffice embeds conversion timestamps and trailer IDs.",
      "Loopback replay ports in rewritten file-host URLs (http://127.0.0.1:<port>/__replay/) are normalised to port 0 before hashing text files and manifest entries.",
    ],
  };
}

export function digestHash(digest: LibraryDigest): string {
  return sha256Bytes(new TextEncoder().encode(JSON.stringify(digest)));
}

export function diffDigests(expected: LibraryDigest, actual: LibraryDigest): DigestDiff {
  const missingFiles: string[] = [];
  const extraFiles: string[] = [];
  const changedFiles: DigestDiff["changedFiles"] = [];

  const expKeys = new Set(Object.keys(expected.files));
  const actKeys = new Set(Object.keys(actual.files));

  for (const k of [...expKeys].sort()) {
    if (!actKeys.has(k)) {
      missingFiles.push(k);
    } else if (JSON.stringify(expected.files[k]) !== JSON.stringify(actual.files[k])) {
      changedFiles.push({ path: k, expected: expected.files[k], actual: actual.files[k] });
    }
  }
  for (const k of [...actKeys].sort()) {
    if (!expKeys.has(k)) {
      extraFiles.push(k);
    }
  }

  const manifestDiffs: DigestDiff["manifestDiffs"] = [];
  const allManifestKeys = new Set([
    ...Object.keys(expected.fileManifest),
    ...Object.keys(actual.fileManifest),
  ]);
  for (const k of [...allManifestKeys].sort()) {
    const e = expected.fileManifest[k];
    const a = actual.fileManifest[k];
    if (JSON.stringify(e) !== JSON.stringify(a)) {
      manifestDiffs.push({ key: k, expected: e ?? null, actual: a ?? null });
    }
  }

  const filePathDiffs: DigestDiff["filePathDiffs"] = [];
  const allPathKeys = new Set([
    ...Object.keys(expected.filePaths),
    ...Object.keys(actual.filePaths),
  ]);
  for (const k of [...allPathKeys].sort()) {
    const e = expected.filePaths[k];
    const a = actual.filePaths[k];
    if (e !== a) {
      filePathDiffs.push({ key: k, expected: e ?? null, actual: a ?? null });
    }
  }

  return { missingFiles, extraFiles, changedFiles, manifestDiffs, filePathDiffs };
}

export function hasDiff(diff: DigestDiff): boolean {
  return (
    diff.missingFiles.length > 0 ||
    diff.extraFiles.length > 0 ||
    diff.changedFiles.length > 0 ||
    diff.manifestDiffs.length > 0 ||
    diff.filePathDiffs.length > 0
  );
}

export function formatDiff(diff: DigestDiff): string {
  const lines: string[] = [];
  if (diff.missingFiles.length > 0) {
    lines.push(`Missing files (${diff.missingFiles.length}):`);
    for (const p of diff.missingFiles) lines.push(`  - ${p}`);
  }
  if (diff.extraFiles.length > 0) {
    lines.push(`Extra files (${diff.extraFiles.length}):`);
    for (const p of diff.extraFiles) lines.push(`  + ${p}`);
  }
  if (diff.changedFiles.length > 0) {
    lines.push(`Changed files (${diff.changedFiles.length}):`);
    for (const c of diff.changedFiles) {
      lines.push(
        `  ~ ${c.path}: expected ${JSON.stringify(c.expected)}, got ${JSON.stringify(c.actual)}`,
      );
    }
  }
  if (diff.manifestDiffs.length > 0) {
    lines.push(`Manifest diffs (${diff.manifestDiffs.length}):`);
    for (const m of diff.manifestDiffs) {
      lines.push(
        `  ~ ${m.key}: expected ${JSON.stringify(m.expected)}, got ${JSON.stringify(m.actual)}`,
      );
    }
  }
  if (diff.filePathDiffs.length > 0) {
    lines.push(`file-paths.json diffs (${diff.filePathDiffs.length}):`);
    for (const fp of diff.filePathDiffs) {
      lines.push(
        `  ~ ${fp.key}: expected ${JSON.stringify(fp.expected)}, got ${JSON.stringify(fp.actual)}`,
      );
    }
  }
  return lines.join("\n");
}

export function writeGolden(filePath: string, digest: LibraryDigest): void {
  writeFileSync(filePath, `${JSON.stringify(digest, null, 2)}\n`, "utf8");
}

export function readGolden(filePath: string): LibraryDigest {
  return JSON.parse(readFileSync(filePath, "utf8")) as LibraryDigest;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  let dataDir: string | null = null;
  let goldenPath: string | null = null;
  let writeGoldenPath: string | null = null;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--golden") {
      goldenPath = args[++i] ?? null;
    } else if (arg === "--write-golden") {
      writeGoldenPath = args[++i] ?? null;
    } else if (!arg.startsWith("--") && !dataDir) {
      dataDir = arg;
    }
  }

  if (!dataDir) {
    console.error(
      "usage: bun app/scripts/sync-bench/digest.ts <data dir> [--write-golden <file>] [--golden <file>]",
    );
    process.exit(1);
  }

  const digest = computeDigest(dataDir);
  const fileCount = Object.keys(digest.files).length;
  console.log(
    `Digest: ${digestHash(digest).slice(0, 16)} (${fileCount} files, ${Object.keys(digest.fileManifest).length} manifest entries, ${Object.keys(digest.filePaths).length} file-paths entries)`,
  );

  if (writeGoldenPath) {
    writeGolden(writeGoldenPath, digest);
    console.log(`Wrote golden digest to ${writeGoldenPath}`);
  }

  if (goldenPath) {
    const expected = readGolden(goldenPath);
    const diff = diffDigests(expected, digest);
    if (hasDiff(diff)) {
      console.error("Digest mismatch against golden:");
      console.error(formatDiff(diff));
      process.exit(1);
    }
    console.log(`Matches golden ${goldenPath}`);
  }
}
