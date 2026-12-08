import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { endpointPattern } from "../summarise";
import type { LoadedRecording, RecordedEntry } from "./loader";
import { normalizeDirectKey, normalizeRequestKey } from "./match";
import { BandwidthCap, CanvasLeakyBucket, EdTokenBucket } from "./ratelimit";
import {
  fromFakeFileUrl,
  rewriteCanvasJson,
  rewriteEdJson,
  rewriteLocationHeader,
  sanitizeRenewTokenBody,
} from "./rewrite";

export interface ReplayOptions {
  latency: "real" | "none";
  scale: number;
  connectMs: number;
  keydOverheadMs: number;
  bandwidthMbps: number;
  canvasLimit: boolean;
  edLimit: boolean;
}

export interface UnmatchedRecord {
  service: "canvas" | "direct" | "ed";
  pattern: string;
}

export interface ReplayStats {
  canvasRequests: number;
  canvasThrottled: number;
  canvasMinRemaining: number | null;
  directRequests: number;
  directNewConnections: number;
  directReusedRequests: number;
  edRequests: number;
  edThrottled: number;
  edWorkspaceSkipped: number;
  guardHits: number;
  guardPatterns: string[];
  unmatched: UnmatchedRecord[];
}

export interface ReplayServers {
  origins: {
    canvas: string;
    fileHost: string;
    ed: string;
    guard: string;
  };
  stats(): ReplayStats;
  close(): Promise<void>;
}

const STREAM_CHUNK_BYTES = 256 * 1024;
const SMALL_CACHE_LIMIT = 256 * 1024;
const CHALLENGE_CONNECT_RE = /^\/api\/challenges\/\d+\/connect$/;
const ED_429_BODY = Buffer.from(
  '{"code":"rate_limit_exceeded","message":"Too many requests!"}',
  "utf8",
);
const CANVAS_403_BODY = Buffer.from("403 Forbidden (Rate Limit Exceeded)", "utf8");
const WORKSPACE_501_BODY = Buffer.from(
  JSON.stringify({
    code: "offline_replay_unsupported",
    message: "Challenge workspace connect is disabled during offline replay",
  }),
  "utf8",
);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function drainRequest(req: http.IncomingMessage): Promise<void> {
  return new Promise((resolve) => {
    req.resume();
    req.once("end", resolve);
    req.once("error", resolve);
  });
}

function writeChunk(res: http.ServerResponse, chunk: Uint8Array): Promise<boolean> {
  if (res.destroyed || res.writableEnded) return Promise.resolve(false);
  const ok = res.write(chunk);
  if (ok) return Promise.resolve(true);
  return new Promise((resolve) => {
    const onDrain = () => {
      cleanup();
      resolve(true);
    };
    const onClose = () => {
      cleanup();
      resolve(false);
    };
    const cleanup = () => {
      res.off("drain", onDrain);
      res.off("close", onClose);
      res.off("error", onClose);
    };
    res.once("drain", onDrain);
    res.once("close", onClose);
    res.once("error", onClose);
  });
}

async function streamBody(
  res: http.ServerResponse,
  body: Uint8Array,
  bodyMs: number,
  options: ReplayOptions,
  bandwidthCap: BandwidthCap,
): Promise<void> {
  if (body.byteLength === 0) {
    res.end();
    return;
  }
  if (options.latency === "none" || options.scale <= 0) {
    res.end(body);
    return;
  }

  const targetBodyMs = Math.max(0, bodyMs) * options.scale;
  const totalBytes = body.byteLength;
  const streamStart = performance.now();

  let offset = 0;
  while (offset < totalBytes) {
    const end = Math.min(offset + STREAM_CHUNK_BYTES, totalBytes);
    const chunk = body.subarray(offset, end);
    const now = performance.now();
    const capFinish = bandwidthCap.reserve(chunk.byteLength, now);
    const recFinish = streamStart + (end / totalBytes) * targetBodyMs;
    const waitMs = Math.max(capFinish, recFinish) - performance.now();
    if (waitMs >= 1) {
      await sleep(waitMs);
    }
    const ok = await writeChunk(res, chunk);
    if (!ok) return;
    offset = end;
  }
  res.end();
}

function listenLoopback(server: http.Server): Promise<string> {
  return new Promise((resolve, reject) => {
    server.keepAliveTimeout = 60_000;
    server.headersTimeout = 65_000;
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      const addr = server.address() as AddressInfo;
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}

export async function startReplayServers(
  recording: LoadedRecording,
  options: ReplayOptions,
): Promise<ReplayServers> {
  const canvasBucket = new CanvasLeakyBucket();
  const edBucket = new EdTokenBucket();
  const bandwidthCap = new BandwidthCap(options.bandwidthMbps, options.scale);

  const smallBodyCache = new Map<string, Uint8Array>();
  const readBody = (entry: RecordedEntry): Uint8Array => {
    if (!entry.bodyPath) return new Uint8Array(0);
    const cached = smallBodyCache.get(entry.bodyPath);
    if (cached) return cached;
    const data = readFileSync(entry.bodyPath);
    if (data.byteLength <= SMALL_CACHE_LIMIT) {
      smallBodyCache.set(entry.bodyPath, data);
    }
    return data;
  };

  const hitCounters = new Map<string, number>();
  const pickEntry = (map: Map<string, RecordedEntry[]>, key: string): RecordedEntry | null => {
    const list = map.get(key);
    if (!list || list.length === 0) return null;
    const idx = hitCounters.get(key) ?? 0;
    hitCounters.set(key, idx + 1);
    return list[idx % list.length];
  };

  const unmatched: UnmatchedRecord[] = [];
  const guardPatterns: string[] = [];
  let canvasRequests = 0;
  let directRequests = 0;
  let directNewConnections = 0;
  let directReusedRequests = 0;
  let edRequests = 0;
  let edWorkspaceSkipped = 0;
  let guardHits = 0;

  let fileHostOrigin = "";

  const copyHeaders = (entry: RecordedEntry): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(entry.headers)) {
      if (k === "content-length" || k === "transfer-encoding" || k === "connection") continue;
      out[k] = v;
    }
    return out;
  };

  const replyUnmatched = (
    res: http.ServerResponse,
    service: "canvas" | "direct" | "ed",
    method: string,
    rawUrl: string,
  ): void => {
    const pattern = endpointPattern(method, rawUrl);
    unmatched.push({ service, pattern });
    const payload = Buffer.from(
      JSON.stringify({ error: "unrecorded_request", service, pattern }),
      "utf8",
    );
    res.writeHead(599, {
      "content-type": "application/json",
      "content-length": String(payload.byteLength),
    });
    res.end(payload);
  };

  const canvasServer = http.createServer(async (req, res) => {
    await drainRequest(req);
    canvasRequests += 1;
    const method = (req.method ?? "GET").toUpperCase();
    const rawPath = req.url ?? "/";
    const key = normalizeRequestKey(method, rawPath);
    const entry = pickEntry(recording.canvas, key);

    if (!entry) {
      replyUnmatched(res, "canvas", method, `${recording.canvasOrigin}${rawPath}`);
      return;
    }

    let rateLimited = false;
    let bucketActive = false;
    let remainingHeader: string | null = null;
    let costHeader: string | null = null;

    if (options.canvasLimit) {
      const arrival = canvasBucket.arrive(performance.now());
      if (!arrival.allowed) {
        rateLimited = true;
        remainingHeader = arrival.remaining.toFixed(2);
        costHeader = "0.0000";
      } else {
        bucketActive = true;
      }
    }

    try {
      if (rateLimited) {
        if (options.latency === "real" && options.scale > 0) {
          await sleep(Math.max(5, 25 * options.scale));
        }
        res.writeHead(403, {
          "content-type": "text/plain; charset=utf-8",
          "content-length": String(CANVAS_403_BODY.byteLength),
          "x-rate-limit-remaining": remainingHeader ?? "0.00",
          "x-request-cost": costHeader ?? "0.0000",
        });
        res.end(CANVAS_403_BODY);
        return;
      }

      if (options.latency === "real" && options.scale > 0) {
        const serverDelay = Math.max(0, entry.ttfbMs - options.keydOverheadMs) * options.scale;
        if (serverDelay >= 1) await sleep(serverDelay);
      }

      const headers = copyHeaders(entry);
      if (headers["location"]) {
        headers["location"] = rewriteLocationHeader(
          headers["location"],
          recording.canvasOrigin,
          recording.canvasOrigin,
          fileHostOrigin,
        );
      }

      let body = readBody(entry);
      const ct = headers["content-type"] ?? "";
      if (body.byteLength > 0 && ct.includes("json")) {
        try {
          const parsed = JSON.parse(new TextDecoder().decode(body));
          const rewritten = rewriteCanvasJson(
            parsed,
            recording.canvasOrigin,
            fileHostOrigin,
            recording.directOrigins,
          );
          body = new TextEncoder().encode(JSON.stringify(rewritten));
        } catch {
          // Leave malformed or partial JSON bytes untouched.
        }
      }

      if (bucketActive) {
        const done = canvasBucket.complete(performance.now(), entry.requestCost);
        bucketActive = false;
        headers["x-rate-limit-remaining"] = done.remaining.toFixed(2);
        headers["x-request-cost"] = done.cost.toFixed(4);
      }

      headers["content-length"] = String(body.byteLength);
      res.writeHead(entry.status, headers);
      await streamBody(res, body, entry.bodyMs, options, bandwidthCap);
    } finally {
      if (bucketActive) {
        canvasBucket.complete(performance.now(), entry.requestCost);
      }
    }
  });

  const seenFileSockets = new WeakSet<object>();
  const fileHostServer = http.createServer(async (req, res) => {
    await drainRequest(req);
    directRequests += 1;
    const isNewConn = !seenFileSockets.has(req.socket);
    if (isNewConn) {
      seenFileSockets.add(req.socket);
      directNewConnections += 1;
    } else {
      directReusedRequests += 1;
    }

    const method = (req.method ?? "GET").toUpperCase();
    const rawPath = req.url ?? "/";
    const origUrl = fromFakeFileUrl(rawPath);
    if (!origUrl) {
      replyUnmatched(res, "direct", method, `${fileHostOrigin}${rawPath}`);
      return;
    }

    const key = normalizeDirectKey(method, origUrl);
    const entry = pickEntry(recording.direct, key);
    if (!entry) {
      replyUnmatched(res, "direct", method, origUrl);
      return;
    }

    if (options.latency === "real" && options.scale > 0) {
      const connectDelay = isNewConn ? options.connectMs : 0;
      const serverTtfb = Math.max(5, entry.ttfbMs - options.connectMs);
      const waitMs = (connectDelay + serverTtfb) * options.scale;
      if (waitMs >= 1) await sleep(waitMs);
    }

    const headers = copyHeaders(entry);
    if (headers["location"]) {
      const origOrigin = new URL(origUrl).origin;
      headers["location"] = rewriteLocationHeader(
        headers["location"],
        origOrigin,
        recording.canvasOrigin,
        fileHostOrigin,
      );
    }

    const body = readBody(entry);
    headers["content-length"] = String(body.byteLength);
    res.writeHead(entry.status, headers);
    await streamBody(res, body, entry.bodyMs, options, bandwidthCap);
  });

  const edServer = http.createServer(async (req, res) => {
    await drainRequest(req);
    edRequests += 1;
    const method = (req.method ?? "GET").toUpperCase();
    const rawPath = req.url ?? "/";
    const pathname = rawPath.split("?")[0] ?? rawPath;
    const key = normalizeRequestKey(method, rawPath);
    const isChallengeConnect = method === "POST" && CHALLENGE_CONNECT_RE.test(pathname);
    const entry = pickEntry(recording.ed, key);

    if (!entry && !isChallengeConnect) {
      replyUnmatched(res, "ed", method, `${recording.edOrigin}${rawPath}`);
      return;
    }

    if (options.edLimit) {
      const taken = edBucket.take(performance.now());
      if (!taken.allowed) {
        if (options.latency === "real" && options.scale > 0) {
          const delay = Math.max(1, (25 - options.keydOverheadMs) * options.scale);
          await sleep(delay);
        }
        res.writeHead(429, {
          "content-type": "application/json",
          "content-length": String(ED_429_BODY.byteLength),
        });
        res.end(ED_429_BODY);
        return;
      }
    }

    if (isChallengeConnect) {
      edWorkspaceSkipped += 1;
      if (options.latency === "real" && options.scale > 0) {
        const ttfb = entry ? entry.ttfbMs : 28;
        const delay = Math.max(0, ttfb - options.keydOverheadMs) * options.scale;
        if (delay >= 1) await sleep(delay);
      }
      res.writeHead(501, {
        "content-type": "application/json",
        "content-length": String(WORKSPACE_501_BODY.byteLength),
      });
      res.end(WORKSPACE_501_BODY);
      return;
    }

    if (options.latency === "real" && options.scale > 0) {
      const serverDelay = Math.max(0, entry!.ttfbMs - options.keydOverheadMs) * options.scale;
      if (serverDelay >= 1) await sleep(serverDelay);
    }

    const headers = copyHeaders(entry!);
    let body = readBody(entry!);
    const ct = headers["content-type"] ?? "";
    if (method === "POST" && pathname === "/api/renew_token" && body.byteLength > 0) {
      body = sanitizeRenewTokenBody(body);
    } else if (body.byteLength > 0 && ct.includes("json")) {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(body));
        const rewritten = rewriteEdJson(parsed, fileHostOrigin);
        body = new TextEncoder().encode(JSON.stringify(rewritten));
      } catch {
        // Leave non-JSON bytes untouched.
      }
    }

    headers["content-length"] = String(body.byteLength);
    res.writeHead(entry!.status, headers);
    await streamBody(res, body, entry!.bodyMs, options, bandwidthCap);
  });

  const guardServer = http.createServer(async (req, res) => {
    await drainRequest(req);
    guardHits += 1;
    const method = (req.method ?? "GET").toUpperCase();
    const rawPath = (req.url ?? "/").split("?")[0] ?? "/";
    guardPatterns.push(`${method} ${rawPath}`);
    const payload = Buffer.from(
      JSON.stringify({ error: "blocked_origin", method, path: rawPath }),
      "utf8",
    );
    res.writeHead(599, {
      "content-type": "application/json",
      "content-length": String(payload.byteLength),
    });
    res.end(payload);
  });

  const [canvas, fileHost, ed, guard] = await Promise.all([
    listenLoopback(canvasServer),
    listenLoopback(fileHostServer),
    listenLoopback(edServer),
    listenLoopback(guardServer),
  ]);
  fileHostOrigin = fileHost;

  return {
    origins: { canvas, fileHost, ed, guard },
    stats(): ReplayStats {
      const cb = canvasBucket.stats();
      const eb = edBucket.stats();
      return {
        canvasRequests,
        canvasThrottled: cb.throttled,
        canvasMinRemaining: cb.minRemaining,
        directRequests,
        directNewConnections,
        directReusedRequests,
        edRequests,
        edThrottled: eb.throttled,
        edWorkspaceSkipped,
        guardHits,
        guardPatterns: [...guardPatterns],
        unmatched: [...unmatched],
      };
    },
    async close(): Promise<void> {
      await Promise.all([
        closeServer(canvasServer),
        closeServer(fileHostServer),
        closeServer(edServer),
        closeServer(guardServer),
      ]);
    },
  };
}
