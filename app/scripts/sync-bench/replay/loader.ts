import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { TraceEvent } from "../summarise";
import { normalizeDirectKey, normalizeRequestKey } from "./match";

export interface RecordedEntry {
  route: string;
  method: string;
  url: string;
  status: number;
  ttfbMs: number;
  totalMs: number;
  bodyMs: number;
  bytes: number;
  headers: Record<string, string>;
  bodyPath: string | null;
  requestCost: number;
}

export interface LoadedRecording {
  traceDir: string;
  canvasOrigin: string;
  edOrigin: string;
  directOrigins: Set<string>;
  canvas: Map<string, RecordedEntry[]>;
  ed: Map<string, RecordedEntry[]>;
  direct: Map<string, RecordedEntry[]>;
  counts: {
    canvas: number;
    ed: number;
    direct: number;
    edSkipped429: number;
  };
}

const DEFAULT_CANVAS_COST = 0.07;

function parseCost(headers: Record<string, string>): number {
  const raw = headers["x-request-cost"];
  if (raw === undefined) return DEFAULT_CANVAS_COST;
  const val = Number.parseFloat(raw);
  return Number.isFinite(val) && val >= 0 ? val : DEFAULT_CANVAS_COST;
}

function toEntry(
  ev: Extract<TraceEvent, { kind: "req" }>,
  traceDir: string,
): RecordedEntry | null {
  if (ev.status === null) return null;
  const ttfbMs = ev.ttfb_ms ?? ev.total_ms;
  const totalMs = Math.max(ev.total_ms, ttfbMs);
  const bodyMs = Math.max(0, totalMs - ttfbMs);
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(ev.headers ?? {})) {
    headers[k.toLowerCase()] = v;
  }
  return {
    route: ev.route,
    method: ev.method.toUpperCase(),
    url: ev.url,
    status: ev.status,
    ttfbMs,
    totalMs,
    bodyMs,
    bytes: ev.bytes,
    headers,
    bodyPath: ev.body ? join(traceDir, ev.body) : null,
    requestCost: parseCost(headers),
  };
}

function pushToMap(map: Map<string, RecordedEntry[]>, key: string, entry: RecordedEntry): void {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  list.push(entry);
}

export function loadRecording(traceDir: string): LoadedRecording {
  const resolvedDir = statSync(traceDir).isDirectory() ? traceDir : traceDir;
  const raw = readFileSync(join(resolvedDir, "trace.ndjson"), "utf8");

  let canvasOrigin: string | null = null;
  let edOrigin: string | null = null;
  const directOrigins = new Set<string>();
  const canvas = new Map<string, RecordedEntry[]>();
  const edRaw = new Map<string, RecordedEntry[]>();
  const direct = new Map<string, RecordedEntry[]>();

  let canvasCount = 0;
  let edCount = 0;
  let directCount = 0;

  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const ev = JSON.parse(trimmed) as TraceEvent;
    if (ev.kind !== "req") continue;
    const entry = toEntry(ev, resolvedDir);
    if (!entry) continue;

    let parsed: URL;
    try {
      parsed = new URL(entry.url);
    } catch {
      continue;
    }
    const origin = parsed.origin.toLowerCase();

    if (entry.route === "canvas") {
      if (!canvasOrigin) canvasOrigin = origin;
      const key = normalizeRequestKey(entry.method, `${parsed.pathname}${parsed.search}`);
      pushToMap(canvas, key, entry);
      canvasCount += 1;
    } else if (entry.route === "ed") {
      if (!edOrigin) edOrigin = origin;
      const key = normalizeRequestKey(entry.method, `${parsed.pathname}${parsed.search}`);
      pushToMap(edRaw, key, entry);
      edCount += 1;
    } else if (entry.route === "direct") {
      directOrigins.add(origin);
      const key = normalizeDirectKey(entry.method, entry.url);
      pushToMap(direct, key, entry);
      directCount += 1;
    }
  }

  if (!canvasOrigin) {
    throw new Error(`No canvas requests found in ${join(resolvedDir, "trace.ndjson")}`);
  }

  // Drop recorded Ed 429 attempts whenever a non-429 response exists for the same request.
  const ed = new Map<string, RecordedEntry[]>();
  let edSkipped429 = 0;
  for (const [key, list] of edRaw.entries()) {
    const non429 = list.filter((e) => e.status !== 429);
    if (non429.length > 0) {
      edSkipped429 += list.length - non429.length;
      ed.set(key, non429);
    } else {
      ed.set(key, list);
    }
  }

  return {
    traceDir: resolvedDir,
    canvasOrigin,
    edOrigin: edOrigin ?? "https://edstem.org",
    directOrigins,
    canvas,
    ed,
    direct,
    counts: {
      canvas: canvasCount,
      ed: edCount,
      direct: directCount,
      edSkipped429,
    },
  };
}
