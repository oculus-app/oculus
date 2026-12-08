import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  computeDigest,
  diffDigests,
  digestHash,
  formatDiff,
  hasDiff,
} from "./digest";
import { loadRecording } from "./replay/loader";
import {
  normalizeDirectKey,
  normalizePath,
  normalizeQuery,
  normalizeRequestKey,
} from "./replay/match";
import {
  BandwidthCap,
  CanvasLeakyBucket,
  EdTokenBucket,
} from "./replay/ratelimit";
import {
  fromFakeFileUrl,
  rewriteCanvasJson,
  rewriteEdJson,
  rewriteLocationHeader,
  sanitizeRenewTokenBody,
  toFakeFileUrl,
} from "./replay/rewrite";
import { startReplayServers } from "./replay/server";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("request matching and normalisation", () => {
  test("query parameters match regardless of order and percent-encoding", () => {
    const a = normalizeRequestKey(
      "get",
      "/api/v1/courses?per_page=100&include[]=term&include[]=account",
    );
    const b = normalizeRequestKey(
      "GET",
      "/api/v1/courses?include%5B%5D=account&include%5b%5d=term&per_page=100",
    );
    expect(a).toBe(b);
  });

  test("path percent-encoding is normalised without collapsing encoded slashes", () => {
    expect(normalizePath("/api/v1/courses/1/pages/project-%3e-times")).toBe(
      normalizePath("/api/v1/courses/1/pages/project-%3E-times"),
    );
    expect(normalizePath("/a/%7euser/file'1.pdf")).toBe(
      normalizePath("/a/~user/file%271.pdf"),
    );
    expect(normalizePath("/a/b%2fc/d")).toBe("/a/b%2Fc/d");
    expect(normalizePath("/a/b%2fc/d")).not.toBe(normalizePath("/a/b/c/d"));
  });

  test("direct URL key normalises origin case, path encoding and query order", () => {
    const a = normalizeDirectKey(
      "GET",
      "https://CDN.Example.Test/files/hello%20world.pdf?token=abc&content_type=application%2Fpdf",
    );
    const b = normalizeDirectKey(
      "get",
      "https://cdn.example.test/files/hello%20world.pdf?content_type=application/pdf&token=abc",
    );
    expect(a).toBe(b);
  });

  test("normalizeQuery handles plus-encoded spaces and bare keys", () => {
    expect(normalizeQuery("?q=hello+world&flag")).toBe(
      normalizeQuery("?flag=&q=hello%20world"),
    );
  });
});

describe("URL rewriting", () => {
  const fileHost = "http://127.0.0.1:45123";
  const canvasOrigin = "https://canvas.example.edu";

  test("toFakeFileUrl and fromFakeFileUrl round-trip exact URLs", () => {
    const orig = "https://cdn.files.example/bucket/Week%201.pdf?token=sig123&a=1";
    const fake = toFakeFileUrl(orig, fileHost);
    expect(fake.startsWith(`${fileHost}/__replay/https/cdn.files.example/`)).toBe(true);
    const parsed = new URL(fake);
    expect(fromFakeFileUrl(`${parsed.pathname}${parsed.search}`)).toBe(orig);
  });

  test("rewriteCanvasJson rewrites public_url and known direct file urls only", () => {
    const directOrigins = new Set(["https://files.example.net"]);
    const payload = {
      public_url: "https://files.example.net/abc/doc.pdf?sig=1",
      items: [
        { url: "https://files.example.net/xyz/raw.pdf" },
        { url: "https://canvas.example.edu/files/99/download" },
        { url: "https://external.example.org/watch?v=1" },
      ],
    };
    const rewritten = rewriteCanvasJson(
      payload,
      canvasOrigin,
      fileHost,
      directOrigins,
    ) as typeof payload;
    expect(rewritten.public_url).toBe(
      `${fileHost}/__replay/https/files.example.net/abc/doc.pdf?sig=1`,
    );
    expect(rewritten.items[0].url).toBe(
      `${fileHost}/__replay/https/files.example.net/xyz/raw.pdf`,
    );
    expect(rewritten.items[1].url).toBe("https://canvas.example.edu/files/99/download");
    expect(rewritten.items[2].url).toBe("https://external.example.org/watch?v=1");
  });

  test("rewriteEdJson rewrites slide file_url", () => {
    const payload = {
      lesson: {
        slides: [
          { id: 1, type: "pdf", file_url: "https://static.ed.example/slides/s1.pdf" },
          { id: 2, type: "document", file_url: null },
        ],
      },
    };
    const rewritten = rewriteEdJson(payload, fileHost) as typeof payload;
    expect(rewritten.lesson.slides[0].file_url).toBe(
      `${fileHost}/__replay/https/static.ed.example/slides/s1.pdf`,
    );
    expect(rewritten.lesson.slides[1].file_url).toBeNull();
  });

  test("rewriteLocationHeader rewrites non-Canvas targets and keeps Canvas targets", () => {
    expect(
      rewriteLocationHeader(
        "https://cdn.files.example/blob?token=x",
        "https://files.example.net",
        canvasOrigin,
        fileHost,
      ),
    ).toBe(`${fileHost}/__replay/https/cdn.files.example/blob?token=x`);

    expect(
      rewriteLocationHeader(
        "/api/v1/courses/1",
        canvasOrigin,
        canvasOrigin,
        fileHost,
      ),
    ).toBe("/api/v1/courses/1");
  });

  test("sanitizeRenewTokenBody replaces recorded token", () => {
    const raw = new TextEncoder().encode(JSON.stringify({ token: "real-secret-jwt" }));
    const cleaned = JSON.parse(new TextDecoder().decode(sanitizeRenewTokenBody(raw)));
    expect(cleaned.token).toBe("bench-ed-token-renewed");
  });
});

describe("rate-limit models", () => {
  test("Canvas leaky bucket stays at 700 remaining under serial traffic", () => {
    const bucket = new CanvasLeakyBucket();
    let t = 0;
    for (let i = 0; i < 100; i++) {
      const a = bucket.arrive(t);
      expect(a.allowed).toBe(true);
      t += 150;
      const done = bucket.complete(t, 0.07);
      expect(done.remaining).toBe(700);
    }
    const st = bucket.stats();
    expect(st.throttled).toBe(0);
    expect(st.minRemaining).toBe(700);
  });

  test("Canvas leaky bucket throttles at 700 high-water mark and recovers by leaking", () => {
    const bucket = new CanvasLeakyBucket();
    for (let i = 0; i < 14; i++) {
      expect(bucket.arrive(0).allowed).toBe(true);
    }
    const fifteenth = bucket.arrive(0);
    expect(fifteenth.allowed).toBe(false);
    expect(fifteenth.remaining).toBe(0);

    // Completing one request replaces 50 with its cost, freeing headroom.
    const done = bucket.complete(100, 0.5);
    expect(done.remaining).toBeCloseTo(50.5, 1);
    expect(bucket.arrive(100).allowed).toBe(true);
    expect(bucket.stats().throttled).toBe(1);
    expect(bucket.stats().minRemaining).toBe(0);
  });

  test("Ed token bucket reproduces first 429 near 290-320 at 20 req/s and ~10 per 2.3s cycle", () => {
    const bucket = new EdTokenBucket(250, 4.3);
    let t = 0;
    let first429Req = -1;
    for (let req = 1; req <= 400; req++) {
      const res = bucket.take(t);
      if (!res.allowed) {
        first429Req = req;
        break;
      }
      t += 50; // 20 req/s
    }
    // 250 / (20 - 4.3) * 20 ≈ 318 requests at 20 req/s.
    expect(first429Req).toBeGreaterThanOrEqual(280);
    expect(first429Req).toBeLessThanOrEqual(330);

    // Steady-state after first 429: 2.0 s client sleep, then requests at ~31 ms (recorded cadence).
    const cycleCounts: number[] = [];
    const cycleDurations: number[] = [];
    for (let cycle = 0; cycle < 5; cycle++) {
      const cycleStart = t;
      t += 2000;
      let ok = 0;
      while (true) {
        const res = bucket.take(t);
        if (!res.allowed) break;
        ok += 1;
        t += 31;
      }
      cycleCounts.push(ok);
      cycleDurations.push(t - cycleStart);
    }
    for (const ok of cycleCounts) {
      expect(ok).toBeGreaterThanOrEqual(9);
      expect(ok).toBeLessThanOrEqual(11);
    }
    for (const dur of cycleDurations) {
      expect(dur).toBeGreaterThanOrEqual(2200);
      expect(dur).toBeLessThanOrEqual(2450);
    }
  });

  test("BandwidthCap serialises concurrent byte transfers at configured Mbps", () => {
    const cap = new BandwidthCap(240, 1); // 30 MB/s = 30_000 bytes/ms
    const f1 = cap.reserve(3_000_000, 1000);
    const f2 = cap.reserve(3_000_000, 1000);
    expect(f1).toBeCloseTo(1100, 3);
    expect(f2).toBeCloseTo(1200, 3);
  });
});

describe("library digest", () => {
  function populateLibrary(
    root: string,
    opts: { port: number; pdfBytes: Buffer; reverseManifest: boolean },
  ): void {
    const filesDir = join(root, "courses", "CS101", "Course", "Files");
    const pagesDir = join(root, "courses", "CS101", "Course", "Pages");
    const agentsDir = join(root, "courses", "CS101", ".oculus", "agents");
    const stateDir = join(root, ".oculus");
    mkdirSync(filesDir, { recursive: true });
    mkdirSync(pagesDir, { recursive: true });
    mkdirSync(agentsDir, { recursive: true });
    mkdirSync(stateDir, { recursive: true });

    writeFileSync(join(filesDir, "slides.pptx"), Buffer.from("fake-pptx-bytes"));
    writeFileSync(join(filesDir, "slides.pptx.pdf"), opts.pdfBytes);
    writeFileSync(
      join(pagesDir, "home.md"),
      `Link: http://127.0.0.1:${opts.port}/__replay/https/files.example/a.pdf\n`,
    );
    symlinkSync("../../../../.oculus/agents/memories/CS101", join(agentsDir, "memories"));

    const manifest = opts.reverseManifest
      ? {
          "ed-slide-2": [`http://127.0.0.1:${opts.port}/__replay/https/ed.example/s.pdf`, 100],
          "1001": ["2026-01-01T00:00:00Z", 15],
        }
      : {
          "1001": ["2026-01-01T00:00:00Z", 15],
          "ed-slide-2": [`http://127.0.0.1:${opts.port}/__replay/https/ed.example/s.pdf`, 100],
        };
    writeFileSync(join(stateDir, "file-manifest.json"), JSON.stringify(manifest));

    const paths = opts.reverseManifest
      ? { "courses/cs101/course/files/b.pdf": 2, "courses/cs101/course/files/a.pdf": 1 }
      : { "courses/cs101/course/files/a.pdf": 1, "courses/cs101/course/files/b.pdf": 2 };
    writeFileSync(join(stateDir, "file-paths.json"), JSON.stringify(paths));
  }

  test("normalises manifest order, replay ports and LibreOffice derived PDF bytes", () => {
    const dirA = makeTempDir("ocb-dig-a-");
    const dirB = makeTempDir("ocb-dig-b-");
    populateLibrary(dirA, {
      port: 41001,
      pdfBytes: Buffer.alloc(5000, 0x41),
      reverseManifest: false,
    });
    populateLibrary(dirB, {
      port: 52002,
      pdfBytes: Buffer.alloc(5024, 0x42),
      reverseManifest: true,
    });

    const dA = computeDigest(dirA);
    const dB = computeDigest(dirB);
    expect(dA.files["CS101/Course/Files/slides.pptx.pdf"].kind).toBe("derived-pdf");
    expect(dA.files["CS101/.oculus/agents/memories"].kind).toBe("symlink");
    expect(hasDiff(diffDigests(dA, dB))).toBe(false);
    expect(digestHash(dA)).toBe(digestHash(dB));
  });

  test("reports missing, extra, changed files and manifest diffs", () => {
    const dirA = makeTempDir("ocb-dig-c-");
    const dirB = makeTempDir("ocb-dig-d-");
    populateLibrary(dirA, {
      port: 41001,
      pdfBytes: Buffer.alloc(5000, 0x41),
      reverseManifest: false,
    });
    populateLibrary(dirB, {
      port: 41001,
      pdfBytes: Buffer.alloc(5000, 0x41),
      reverseManifest: false,
    });
    writeFileSync(join(dirB, "courses", "CS101", "Course", "Pages", "home.md"), "altered\n");
    writeFileSync(join(dirB, "courses", "CS101", "Course", "Pages", "extra.md"), "new\n");
    writeFileSync(
      join(dirB, ".oculus", "file-manifest.json"),
      JSON.stringify({ "1001": ["2026-01-02T00:00:00Z", 15] }),
    );

    const diff = diffDigests(computeDigest(dirA), computeDigest(dirB));
    expect(hasDiff(diff)).toBe(true);
    expect(diff.extraFiles).toEqual(["CS101/Course/Pages/extra.md"]);
    expect(diff.changedFiles.map((c) => c.path)).toEqual(["CS101/Course/Pages/home.md"]);
    expect(diff.manifestDiffs.length).toBe(2);
    expect(formatDiff(diff)).toContain("Extra files (1):");
  });
});

describe("synthetic replay servers", () => {
  function writeBody(bodiesDir: string, content: string | Uint8Array): string {
    const buf = typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content);
    const hash = createHash("sha256").update(buf).digest("hex");
    writeFileSync(join(bodiesDir, `${hash}.bin`), buf);
    return `bodies/${hash}.bin`;
  }

  function httpGet(
    url: string,
    agent: http.Agent,
  ): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
    return new Promise((resolve, reject) => {
      const req = http.get(url, { agent }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(Buffer.from(c)));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      });
      req.on("error", reject);
    });
  }

  test("serves Canvas, file host redirects/downloads, Ed 501 connect, 599 unmatched and guard", async () => {
    const traceDir = makeTempDir("ocb-trace-");
    const bodiesDir = join(traceDir, "bodies");
    mkdirSync(bodiesDir, { recursive: true });

    const pubBody = writeBody(
      bodiesDir,
      JSON.stringify({ public_url: "https://files.example.net/f/1?sig=aaa" }),
    );
    const cdnBody = writeBody(bodiesDir, "%PDF-synthetic-bytes");
    const edThreadBody = writeBody(bodiesDir, JSON.stringify({ thread: { id: 7 } }));
    const ed429Body = writeBody(bodiesDir, '{"message":"rate limited"}');
    const edConnectBody = writeBody(bodiesDir, JSON.stringify({ workspace_id: "w1", ticket: "t" }));

    const events = [
      { kind: "start", wall: "2026-01-01T00:00:00Z", version: 1, record: true },
      {
        kind: "req",
        t: 0,
        route: "canvas",
        method: "GET",
        url: "https://canvas.example.edu/api/v1/files/1/public_url",
        status: 200,
        ttfb_ms: 100,
        total_ms: 100,
        bytes: 60,
        attempt: 0,
        headers: { "content-type": "application/json", "x-request-cost": "0.08" },
        body: pubBody,
        error: null,
        thread: "t1",
      },
      {
        kind: "req",
        t: 110,
        route: "direct",
        method: "GET",
        url: "https://files.example.net/f/1?sig=aaa",
        status: 302,
        ttfb_ms: 65,
        total_ms: 65,
        bytes: 0,
        attempt: 0,
        headers: { location: "https://cdn.example.net/blob/1.pdf?token=bbb" },
        body: null,
        error: null,
        thread: "t1",
      },
      {
        kind: "req",
        t: 180,
        route: "direct",
        method: "GET",
        url: "https://cdn.example.net/blob/1.pdf?token=bbb",
        status: 200,
        ttfb_ms: 120,
        total_ms: 140,
        bytes: 20,
        attempt: 0,
        headers: { "content-type": "application/pdf" },
        body: cdnBody,
        error: null,
        thread: "t1",
      },
      {
        kind: "req",
        t: 330,
        route: "ed",
        method: "GET",
        url: "https://edstem.org/api/threads/7",
        status: 429,
        ttfb_ms: 25,
        total_ms: 25,
        bytes: 25,
        attempt: 0,
        headers: { "content-type": "application/json" },
        body: ed429Body,
        error: null,
        thread: "t1",
      },
      {
        kind: "req",
        t: 2360,
        route: "ed",
        method: "GET",
        url: "https://edstem.org/api/threads/7",
        status: 200,
        ttfb_ms: 30,
        total_ms: 30,
        bytes: 19,
        attempt: 1,
        headers: { "content-type": "application/json" },
        body: edThreadBody,
        error: null,
        thread: "t1",
      },
      {
        kind: "req",
        t: 2400,
        route: "ed",
        method: "POST",
        url: "https://edstem.org/api/challenges/99/connect",
        status: 201,
        ttfb_ms: 30,
        total_ms: 30,
        bytes: 34,
        attempt: 0,
        headers: { "content-type": "application/json" },
        body: edConnectBody,
        error: null,
        thread: "t1",
      },
      { kind: "end", t: 2500 },
    ];
    writeFileSync(
      join(traceDir, "trace.ndjson"),
      `${events.map((e) => JSON.stringify(e)).join("\n")}\n`,
    );

    const rec = loadRecording(traceDir);
    expect(rec.counts.edSkipped429).toBe(1);

    const servers = await startReplayServers(rec, {
      latency: "none",
      scale: 1,
      connectMs: 50,
      keydOverheadMs: 2,
      bandwidthMbps: 240,
      canvasLimit: true,
      edLimit: true,
    });
    const keepAliveAgent = new http.Agent({ keepAlive: true, maxSockets: 1 });

    try {
      const pubRes = await fetch(`${servers.origins.canvas}/api/v1/files/1/public_url`);
      expect(pubRes.status).toBe(200);
      expect(pubRes.headers.get("x-rate-limit-remaining")).not.toBeNull();
      const pubJson = (await pubRes.json()) as { public_url: string };
      expect(pubJson.public_url.startsWith(servers.origins.fileHost)).toBe(true);

      // Two requests over one keep-alive agent exercise connection reuse accounting.
      const hop1 = await httpGet(pubJson.public_url, keepAliveAgent);
      expect(hop1.status).toBe(302);
      const loc = hop1.headers.location!;
      expect(loc.startsWith(servers.origins.fileHost)).toBe(true);

      const hop2 = await httpGet(loc, keepAliveAgent);
      expect(hop2.status).toBe(200);
      expect(hop2.body).toBe("%PDF-synthetic-bytes");

      // Ed serves the 200 (not the recorded 429).
      const edRes = await fetch(`${servers.origins.ed}/api/threads/7`);
      expect(edRes.status).toBe(200);
      expect(await edRes.json()).toEqual({ thread: { id: 7 } });

      // Challenge connect returns 501 so no live websocket is opened.
      const connRes = await fetch(`${servers.origins.ed}/api/challenges/99/connect`, {
        method: "POST",
      });
      expect(connRes.status).toBe(501);

      // Unrecorded request returns 599 and is tracked.
      const missRes = await fetch(`${servers.origins.canvas}/api/v1/not-recorded`);
      expect(missRes.status).toBe(599);

      // Guard sink returns 599 and counts hits.
      const guardRes = await fetch(`${servers.origins.guard}/idp/idx/introspect`);
      expect(guardRes.status).toBe(599);

      const st = servers.stats();
      expect(st.directNewConnections).toBe(1);
      expect(st.directReusedRequests).toBe(1);
      expect(st.edWorkspaceSkipped).toBe(1);
      expect(st.unmatched.length).toBe(1);
      expect(st.guardHits).toBe(1);
    } finally {
      keepAliveAgent.destroy();
      await servers.close();
    }
  });
});
