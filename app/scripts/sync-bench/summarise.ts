#!/usr/bin/env bun
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export type TraceEvent =
  | { kind: "start"; wall: string; version: number; record: boolean }
  | { kind: "end"; t: number }
  | {
      kind: "req";
      t: number;
      route: string;
      method: string;
      url: string;
      status: number | null;
      ttfb_ms: number | null;
      total_ms: number;
      bytes: number;
      attempt: number;
      headers: Record<string, string>;
      body: string | null;
      error: string | null;
      thread: string;
      req_bytes?: number;
      req_body?: string;
    }
  | {
      kind: "span";
      t: number;
      dur_ms: number;
      name: string;
      course: string;
      label: string;
      thread: string;
    };

export interface SpanTotals {
  count: number;
  total_ms: number;
}

export interface RouteTotals {
  count: number;
  total_ms: number;
  bytes: number;
}

export interface EndpointStats {
  pattern: string;
  count: number;
  total_ms: number;
  median_ms: number;
  p95_ms: number;
}

export interface SlowRequest {
  route: string;
  pattern: string;
  status: number | null;
  total_ms: number;
  ttfb_ms: number | null;
  bytes: number;
  attempt: number;
}

export interface Distribution {
  count: number;
  sum: number;
  min: number;
  median: number;
  p95: number;
  max: number;
}

export interface Summary {
  wall_ms: number;
  recorded: boolean;
  courses: Record<string, SpanTotals>;
  phases: Record<string, SpanTotals>;
  routes: Record<string, RouteTotals>;
  total_req_ms: number;
  total_reqs: number;
  reqs_per_sec: number;
  covered_ms: number;
  unexplained_ms: number;
  endpoints: EndpointStats[];
  slowest: SlowRequest[];
  request_cost: Distribution | null;
  min_rate_limit_remaining: number | null;
  direct_throughput_bps: number | null;
  work_spans: Record<string, SpanTotals>;
  lower_bounds: {
    actual_wall_ms: number;
    longest_request_ms: number;
    longest_request_pattern: string | null;
    parallel_4_ms: number;
    parallel_8_ms: number;
    parallel_16_ms: number;
    rate_limit_floor_ms: number | null;
  };
}

const CONTAINER_SPANS = new Set(["run", "course", "phase"]);
const WORK_SPAN_NAMES = [
  "office_convert",
  "office_wait",
  "sheet_convert",
  "html_to_md",
  "db_write",
  "write",
  "manifest_save",
  "agent_docs",
  "ed_429_wait",
  "ed_ws_connect",
  "download",
  "downloads_wait",
];

/** Normalise a URL into a pattern: numeric path segments become `:id`, query values are dropped. */
export function urlPattern(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const segments = parsed.pathname
      .replace(/%3Cticket%3E/gi, "<ticket>")
      .split("/")
      .map((seg) => (/^\d+$/.test(seg) ? ":id" : seg));
    const keys = Array.from(new Set(parsed.searchParams.keys())).sort();
    const qs = keys.length > 0 ? `?${keys.join("&")}` : "";
    return `${parsed.host}${segments.join("/")}${qs}`;
  } catch {
    const noQuery = rawUrl.split("?")[0] ?? rawUrl;
    return noQuery.replace(/\/\d+(?=\/|$)/g, "/:id");
  }
}

export function endpointPattern(method: string, rawUrl: string): string {
  return `${method.toUpperCase()} ${urlPattern(rawUrl)}`;
}

export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function mergeIntervals(intervals: [number, number][]): number {
  if (intervals.length === 0) return 0;
  const sorted = intervals
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  if (sorted.length === 0) return 0;
  let total = 0;
  let [curStart, curEnd] = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    const [s, e] = sorted[i];
    if (s <= curEnd) {
      if (e > curEnd) curEnd = e;
    } else {
      total += curEnd - curStart;
      curStart = s;
      curEnd = e;
    }
  }
  total += curEnd - curStart;
  return total;
}

export function parseTrace(raw: string): TraceEvent[] {
  const events: TraceEvent[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    events.push(JSON.parse(trimmed) as TraceEvent);
  }
  return events;
}

export function summarise(events: TraceEvent[]): Summary {
  let recorded = false;
  let endT: number | null = null;
  let maxEventEnd = 0;

  const courses: Record<string, SpanTotals> = {};
  const phases: Record<string, SpanTotals> = {};
  const routes: Record<string, RouteTotals> = {};
  const workSpans: Record<string, SpanTotals> = {
    office_convert: { count: 0, total_ms: 0 },
    sheet_convert: { count: 0, total_ms: 0 },
    html_to_md: { count: 0, total_ms: 0 },
    db_write: { count: 0, total_ms: 0 },
    write: { count: 0, total_ms: 0 },
  };

  const intervals: [number, number][] = [];
  const byPattern = new Map<string, number[]>();
  const reqs: Extract<TraceEvent, { kind: "req" }>[] = [];
  const costs: number[] = [];
  let minRateLimitRemaining: number | null = null;

  for (const ev of events) {
    if (ev.kind === "start") {
      recorded = ev.record;
    } else if (ev.kind === "end") {
      endT = Math.max(endT ?? 0, ev.t);
    } else if (ev.kind === "span") {
      const end = ev.t + ev.dur_ms;
      if (end > maxEventEnd) maxEventEnd = end;

      if (ev.name === "course") {
        const key = ev.course || ev.label || "(unknown)";
        const cur = courses[key] ?? { count: 0, total_ms: 0 };
        cur.count += 1;
        cur.total_ms += ev.dur_ms;
        courses[key] = cur;
      } else if (ev.name === "phase") {
        const key = ev.label || "(unnamed)";
        const cur = phases[key] ?? { count: 0, total_ms: 0 };
        cur.count += 1;
        cur.total_ms += ev.dur_ms;
        phases[key] = cur;
      }

      if (!CONTAINER_SPANS.has(ev.name)) {
        intervals.push([ev.t, end]);
        if (WORK_SPAN_NAMES.includes(ev.name) || ev.name in workSpans) {
          const cur = workSpans[ev.name] ?? { count: 0, total_ms: 0 };
          cur.count += 1;
          cur.total_ms += ev.dur_ms;
          workSpans[ev.name] = cur;
        }
      }
    } else if (ev.kind === "req") {
      reqs.push(ev);
      const end = ev.t + ev.total_ms;
      if (end > maxEventEnd) maxEventEnd = end;
      intervals.push([ev.t, end]);

      const rt = routes[ev.route] ?? { count: 0, total_ms: 0, bytes: 0 };
      rt.count += 1;
      rt.total_ms += ev.total_ms;
      rt.bytes += ev.bytes;
      routes[ev.route] = rt;

      const pat = endpointPattern(ev.method, ev.url);
      let list = byPattern.get(pat);
      if (!list) {
        list = [];
        byPattern.set(pat, list);
      }
      list.push(ev.total_ms);

      const costRaw = ev.headers?.["x-request-cost"];
      if (costRaw !== undefined) {
        const val = Number.parseFloat(costRaw);
        if (Number.isFinite(val)) costs.push(val);
      }
      const remRaw = ev.headers?.["x-rate-limit-remaining"];
      if (remRaw !== undefined) {
        const val = Number.parseFloat(remRaw);
        if (Number.isFinite(val)) {
          minRateLimitRemaining =
            minRateLimitRemaining === null ? val : Math.min(minRateLimitRemaining, val);
        }
      }
    }
  }

  const wallMs = endT !== null ? Math.max(endT, maxEventEnd) : maxEventEnd;
  const clampedIntervals: [number, number][] = intervals.map(([s, e]) => [
    Math.max(0, Math.min(s, wallMs)),
    Math.max(0, Math.min(e, wallMs)),
  ]);
  const coveredMs = mergeIntervals(clampedIntervals);
  const unexplainedMs = Math.max(0, wallMs - coveredMs);

  const totalReqMs = Object.values(routes).reduce((acc, r) => acc + r.total_ms, 0);
  const reqsPerSec = wallMs > 0 ? reqs.length / (wallMs / 1000) : 0;

  const endpoints: EndpointStats[] = Array.from(byPattern.entries())
    .map(([pattern, times]) => {
      const sorted = [...times].sort((a, b) => a - b);
      const total = sorted.reduce((acc, x) => acc + x, 0);
      return {
        pattern,
        count: sorted.length,
        total_ms: total,
        median_ms: percentile(sorted, 50),
        p95_ms: percentile(sorted, 95),
      };
    })
    .sort((a, b) => b.total_ms - a.total_ms)
    .slice(0, 20);

  const slowest: SlowRequest[] = [...reqs]
    .sort((a, b) => b.total_ms - a.total_ms)
    .slice(0, 20)
    .map((r) => ({
      route: r.route,
      pattern: endpointPattern(r.method, r.url),
      status: r.status,
      total_ms: r.total_ms,
      ttfb_ms: r.ttfb_ms,
      bytes: r.bytes,
      attempt: r.attempt,
    }));

  let requestCost: Distribution | null = null;
  if (costs.length > 0) {
    const sorted = [...costs].sort((a, b) => a - b);
    requestCost = {
      count: sorted.length,
      sum: sorted.reduce((acc, x) => acc + x, 0),
      min: sorted[0],
      median: percentile(sorted, 50),
      p95: percentile(sorted, 95),
      max: sorted[sorted.length - 1],
    };
  }

  const direct = routes["direct"];
  const directThroughputBps =
    direct && direct.total_ms > 0 ? direct.bytes / (direct.total_ms / 1000) : null;

  const longest = slowest[0];
  const rateLimitFloorMs = requestCost ? (requestCost.sum / 10) * 1000 : null;

  return {
    wall_ms: wallMs,
    recorded,
    courses,
    phases,
    routes,
    total_req_ms: totalReqMs,
    total_reqs: reqs.length,
    reqs_per_sec: reqsPerSec,
    covered_ms: coveredMs,
    unexplained_ms: unexplainedMs,
    endpoints,
    slowest,
    request_cost: requestCost,
    min_rate_limit_remaining: minRateLimitRemaining,
    direct_throughput_bps: directThroughputBps,
    work_spans: workSpans,
    lower_bounds: {
      actual_wall_ms: wallMs,
      longest_request_ms: longest?.total_ms ?? 0,
      longest_request_pattern: longest?.pattern ?? null,
      parallel_4_ms: totalReqMs / 4,
      parallel_8_ms: totalReqMs / 8,
      parallel_16_ms: totalReqMs / 16,
      rate_limit_floor_ms: rateLimitFloorMs,
    },
  };
}

function fmtMs(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${ms.toFixed(1)}ms`;
}

function fmtBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function formatSummary(s: Summary): string {
  const lines: string[] = [];
  const pct = (part: number) =>
    s.wall_ms > 0 ? `${((part / s.wall_ms) * 100).toFixed(1)}%` : "0.0%";

  lines.push(`Wall time: ${fmtMs(s.wall_ms)} (${s.total_reqs} requests, ${s.reqs_per_sec.toFixed(2)} req/s, record=${s.recorded})`);
  lines.push(`Covered (requests + work spans): ${fmtMs(s.covered_ms)} (${pct(s.covered_ms)})`);
  lines.push(`Unexplained wall time:           ${fmtMs(s.unexplained_ms)} (${pct(s.unexplained_ms)})`);

  const courseEntries = Object.entries(s.courses).sort((a, b) => b[1].total_ms - a[1].total_ms);
  if (courseEntries.length > 0) {
    lines.push("", "Courses:");
    for (const [code, t] of courseEntries) {
      lines.push(`  ${code.padEnd(24)} ${fmtMs(t.total_ms).padStart(10)} (${pct(t.total_ms)})`);
    }
  }

  const phaseEntries = Object.entries(s.phases).sort((a, b) => b[1].total_ms - a[1].total_ms);
  if (phaseEntries.length > 0) {
    lines.push("", "Phases:");
    for (const [name, t] of phaseEntries) {
      lines.push(
        `  ${name.padEnd(24)} ${fmtMs(t.total_ms).padStart(10)} (${String(t.count).padStart(3)}x, ${pct(t.total_ms)})`,
      );
    }
  }

  lines.push("", "Requests by route:");
  const routeEntries = Object.entries(s.routes).sort((a, b) => b[1].total_ms - a[1].total_ms);
  for (const [route, r] of routeEntries) {
    lines.push(
      `  ${route.padEnd(14)} ${String(r.count).padStart(5)} reqs  ${fmtMs(r.total_ms).padStart(10)}  ${fmtBytes(r.bytes).padStart(10)}`,
    );
  }
  if (s.direct_throughput_bps !== null) {
    lines.push(`  direct throughput (time-weighted): ${fmtBytes(s.direct_throughput_bps)}/s`);
  }

  lines.push("", "Work spans:");
  for (const [name, t] of Object.entries(s.work_spans)) {
    lines.push(
      `  ${name.padEnd(18)} ${String(t.count).padStart(5)}x  ${fmtMs(t.total_ms).padStart(10)} (${pct(t.total_ms)})`,
    );
  }

  lines.push("", "Rate limits & cost:");
  if (s.request_cost) {
    const c = s.request_cost;
    lines.push(
      `  x-request-cost: sum=${c.sum.toFixed(2)} (n=${c.count}, min=${c.min.toFixed(3)}, med=${c.median.toFixed(3)}, p95=${c.p95.toFixed(3)}, max=${c.max.toFixed(3)})`,
    );
  } else {
    lines.push("  x-request-cost: none observed");
  }
  lines.push(
    `  min x-rate-limit-remaining: ${s.min_rate_limit_remaining !== null ? s.min_rate_limit_remaining.toFixed(2) : "none observed"}`,
  );
  lines.push(`  requests/sec: ${s.reqs_per_sec.toFixed(2)}`);

  if (s.endpoints.length > 0) {
    lines.push("", "Top 20 endpoints by total time:");
    for (const ep of s.endpoints) {
      lines.push(
        `  ${String(ep.count).padStart(4)}x  total=${fmtMs(ep.total_ms).padStart(8)}  med=${fmtMs(ep.median_ms).padStart(8)}  p95=${fmtMs(ep.p95_ms).padStart(8)}  ${ep.pattern}`,
      );
    }
  }

  if (s.slowest.length > 0) {
    lines.push("", "Top 20 slowest single requests:");
    for (const r of s.slowest) {
      lines.push(
        `  ${fmtMs(r.total_ms).padStart(9)}  [${r.route}] status=${r.status ?? "err"}  ${fmtBytes(r.bytes).padStart(9)}  ${r.pattern}`,
      );
    }
  }

  const lb = s.lower_bounds;
  lines.push("", `Lower bounds (vs actual wall time ${fmtMs(lb.actual_wall_ms)}):`);
  lines.push(
    `  (a) longest single request:    ${fmtMs(lb.longest_request_ms).padStart(10)}  ${lb.longest_request_pattern ?? ""}`,
  );
  lines.push(
    `  (b) total req time / 4:        ${fmtMs(lb.parallel_4_ms).padStart(10)}  (actual ${fmtMs(lb.actual_wall_ms)})`,
  );
  lines.push(
    `      total req time / 8:        ${fmtMs(lb.parallel_8_ms).padStart(10)}  (actual ${fmtMs(lb.actual_wall_ms)})`,
  );
  lines.push(
    `      total req time / 16:       ${fmtMs(lb.parallel_16_ms).padStart(10)}  (actual ${fmtMs(lb.actual_wall_ms)})`,
  );
  lines.push(
    `  (c) Canvas cost / 10 units/s:  ${(lb.rate_limit_floor_ms !== null ? fmtMs(lb.rate_limit_floor_ms) : "n/a").padStart(10)}  (actual ${fmtMs(lb.actual_wall_ms)})`,
  );

  return lines.join("\n");
}

function resolveTracePath(arg: string): string {
  try {
    if (statSync(arg).isDirectory()) return join(arg, "trace.ndjson");
  } catch {
    // Fall through and let readFileSync report the missing path.
  }
  return arg;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const asJson = args.includes("--json");
  const target = args.find((a) => !a.startsWith("--"));
  if (!target) {
    console.error("usage: bun app/scripts/sync-bench/summarise.ts <trace dir> [--json]");
    process.exit(1);
  }
  const tracePath = resolveTracePath(target);
  const raw = readFileSync(tracePath, "utf8");
  const summary = summarise(parseTrace(raw));
  if (asJson) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(formatSummary(summary));
  }
}
