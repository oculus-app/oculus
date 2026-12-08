import { expect, test } from "bun:test";
import {
  endpointPattern,
  formatSummary,
  parseTrace,
  summarise,
  urlPattern,
} from "./summarise";

const SAMPLE_TRACE = [
  JSON.stringify({ kind: "start", wall: "2026-08-01T00:00:00.000Z", version: 1, record: false }),
  JSON.stringify({ kind: "span", t: 0, dur_ms: 1000, name: "course", course: "COMP10001", label: "COMP10001", thread: "ThreadId(1)" }),
  JSON.stringify({ kind: "span", t: 0, dur_ms: 400, name: "phase", course: "COMP10001", label: "modules", thread: "ThreadId(1)" }),
  JSON.stringify({ kind: "req", t: 10, route: "canvas", method: "GET", url: "https://canvas.example.edu/api/v1/courses/42/modules?per_page=100&include[]=items", status: 200, ttfb_ms: 80, total_ms: 100, bytes: 2000, attempt: 0, headers: { "x-request-cost": "1.5", "x-rate-limit-remaining": "698.5" }, body: null, error: null, thread: "ThreadId(1)" }),
  JSON.stringify({ kind: "req", t: 120, route: "canvas", method: "GET", url: "https://canvas.example.edu/api/v1/courses/99/modules?include[]=items&per_page=50", status: 200, ttfb_ms: 180, total_ms: 200, bytes: 4000, attempt: 0, headers: { "x-request-cost": "2.5", "x-rate-limit-remaining": "696.0" }, body: null, error: null, thread: "ThreadId(1)" }),
  JSON.stringify({ kind: "req", t: 350, route: "direct", method: "GET", url: "https://cdn.example.net/files/777/slides.pdf?sig=SECRET123&expires=999", status: 200, ttfb_ms: 50, total_ms: 250, bytes: 500_000, attempt: 0, headers: { "content-type": "application/pdf" }, body: null, error: null, thread: "ThreadId(1)" }),
  JSON.stringify({ kind: "span", t: 600, dur_ms: 50, name: "html_to_md", course: "COMP10001", label: "Course/Pages/intro.md", thread: "ThreadId(1)" }),
  JSON.stringify({ kind: "span", t: 650, dur_ms: 30, name: "write", course: "COMP10001", label: "Course/Files/slides.pdf", thread: "ThreadId(1)" }),
  JSON.stringify({ kind: "span", t: 700, dur_ms: 20, name: "db_write", course: "COMP10001", label: "courses/COMP10001/Course/Files/slides.pdf", thread: "ThreadId(1)" }),
  JSON.stringify({ kind: "end", t: 1000 }),
].join("\n");

test("urlPattern normalises numeric ids and drops query values", () => {
  expect(
    urlPattern("https://canvas.example.edu/api/v1/courses/12345/files/678?per_page=100&include[]=a"),
  ).toBe("canvas.example.edu/api/v1/courses/:id/files/:id?include[]&per_page");
  expect(
    endpointPattern("get", "https://cdn.example.net/download/doc.pdf?sig=topsecret&token=xyz"),
  ).toBe("GET cdn.example.net/download/doc.pdf?sig&token");
});

test("summarise computes wall time, routes, patterns, cost, throughput, and lower bounds", () => {
  const events = parseTrace(SAMPLE_TRACE);
  expect(events).toHaveLength(10);

  const s = summarise(events);
  expect(s.wall_ms).toBe(1000);
  expect(s.courses["COMP10001"]).toEqual({ count: 1, total_ms: 1000 });
  expect(s.phases["modules"]).toEqual({ count: 1, total_ms: 400 });

  expect(s.routes["canvas"]).toEqual({ count: 2, total_ms: 300, bytes: 6000 });
  expect(s.routes["direct"]).toEqual({ count: 1, total_ms: 250, bytes: 500_000 });
  expect(s.total_req_ms).toBe(550);
  expect(s.reqs_per_sec).toBeCloseTo(3, 5);

  // Leaf intervals: [10,110] (100), [120,320] (200), [350,600] (250), [600,650] (50), [650,680] (30), [700,720] (20) = 650ms.
  expect(s.covered_ms).toBe(650);
  expect(s.unexplained_ms).toBe(350);

  expect(s.endpoints[0]).toEqual({
    pattern: "GET canvas.example.edu/api/v1/courses/:id/modules?include[]&per_page",
    count: 2,
    total_ms: 300,
    median_ms: 150,
    p95_ms: 195,
  });

  // Slowest never leaks signed query values.
  expect(s.slowest[0].pattern).toBe("GET cdn.example.net/files/:id/slides.pdf?expires&sig");
  expect(s.slowest[0].total_ms).toBe(250);

  expect(s.request_cost).toEqual({
    count: 2,
    sum: 4,
    min: 1.5,
    median: 2,
    p95: 2.45,
    max: 2.5,
  });
  expect(s.min_rate_limit_remaining).toBe(696);
  expect(s.direct_throughput_bps).toBe(2_000_000);

  expect(s.work_spans["html_to_md"]).toEqual({ count: 1, total_ms: 50 });
  expect(s.work_spans["write"]).toEqual({ count: 1, total_ms: 30 });
  expect(s.work_spans["db_write"]).toEqual({ count: 1, total_ms: 20 });
  expect(s.work_spans["office_convert"]).toEqual({ count: 0, total_ms: 0 });
  expect(s.work_spans["sheet_convert"]).toEqual({ count: 0, total_ms: 0 });

  expect(s.lower_bounds.longest_request_ms).toBe(250);
  expect(s.lower_bounds.parallel_4_ms).toBeCloseTo(137.5, 5);
  expect(s.lower_bounds.parallel_8_ms).toBeCloseTo(68.75, 5);
  expect(s.lower_bounds.parallel_16_ms).toBeCloseTo(34.375, 5);
  expect(s.lower_bounds.rate_limit_floor_ms).toBeCloseTo(400, 5);

  const text = formatSummary(s);
  expect(text).toContain("Lower bounds");
  expect(text).not.toContain("SECRET123");
});
