export const REPLAY_PREFIX = "/__replay/";

export function toFakeFileUrl(originalUrl: string, fileHostOrigin: string): string {
  const parsed = new URL(originalUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return originalUrl;
  }
  const scheme = parsed.protocol.slice(0, -1);
  const base = fileHostOrigin.replace(/\/+$/, "");
  return `${base}${REPLAY_PREFIX}${scheme}/${parsed.host}${parsed.pathname}${parsed.search}`;
}

export function fromFakeFileUrl(reqPathAndQuery: string): string | null {
  if (!reqPathAndQuery.startsWith(REPLAY_PREFIX)) return null;
  const rest = reqPathAndQuery.slice(REPLAY_PREFIX.length);
  const schemeEnd = rest.indexOf("/");
  if (schemeEnd === -1) return null;
  const scheme = rest.slice(0, schemeEnd);
  if (scheme !== "http" && scheme !== "https") return null;

  const afterScheme = rest.slice(schemeEnd + 1);
  const hostEnd = afterScheme.search(/[/?]/);
  if (hostEnd === -1) {
    if (!afterScheme) return null;
    return `${scheme}://${afterScheme}/`;
  }
  const host = afterScheme.slice(0, hostEnd);
  if (!host) return null;
  const tail = afterScheme.slice(hostEnd);
  return `${scheme}://${host}${tail.startsWith("/") ? tail : `/${tail}`}`;
}

function isHttpUrl(val: string): URL | null {
  if (!val.startsWith("http://") && !val.startsWith("https://")) return null;
  try {
    return new URL(val);
  } catch {
    return null;
  }
}

export function rewriteCanvasJson(
  value: unknown,
  canvasOrigin: string,
  fileHostOrigin: string,
  directOrigins: ReadonlySet<string>,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) =>
      rewriteCanvasJson(item, canvasOrigin, fileHostOrigin, directOrigins),
    );
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === "public_url" && typeof v === "string") {
        const parsed = isHttpUrl(v);
        if (parsed && parsed.origin.toLowerCase() !== canvasOrigin.toLowerCase()) {
          out[k] = toFakeFileUrl(v, fileHostOrigin);
          continue;
        }
      }
      if (k === "url" && typeof v === "string") {
        const parsed = isHttpUrl(v);
        if (
          parsed &&
          parsed.origin.toLowerCase() !== canvasOrigin.toLowerCase() &&
          directOrigins.has(parsed.origin.toLowerCase())
        ) {
          out[k] = toFakeFileUrl(v, fileHostOrigin);
          continue;
        }
      }
      out[k] = rewriteCanvasJson(v, canvasOrigin, fileHostOrigin, directOrigins);
    }
    return out;
  }
  return value;
}

export function rewriteEdJson(value: unknown, fileHostOrigin: string): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => rewriteEdJson(item, fileHostOrigin));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === "file_url" && typeof v === "string") {
        const parsed = isHttpUrl(v);
        if (parsed) {
          out[k] = toFakeFileUrl(v, fileHostOrigin);
          continue;
        }
      }
      out[k] = rewriteEdJson(v, fileHostOrigin);
    }
    return out;
  }
  return value;
}

export function rewriteLocationHeader(
  location: string,
  requestOrigin: string,
  canvasOrigin: string,
  fileHostOrigin: string,
): string {
  let resolved: URL;
  try {
    resolved = new URL(location.trim(), requestOrigin);
  } catch {
    return location;
  }
  if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
    return location;
  }
  if (resolved.origin.toLowerCase() === canvasOrigin.toLowerCase()) {
    return location;
  }
  return toFakeFileUrl(resolved.toString(), fileHostOrigin);
}

export function sanitizeRenewTokenBody(raw: Uint8Array): Uint8Array {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(raw)) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && typeof parsed.token === "string") {
      return new TextEncoder().encode(
        JSON.stringify({ ...parsed, token: "bench-ed-token-renewed" }),
      );
    }
  } catch {
    // Non-JSON error bodies pass through unchanged.
  }
  return raw;
}
