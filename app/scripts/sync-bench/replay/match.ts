const UNRESERVED = /^[A-Za-z0-9\-._~]$/;

function encodeRfc3986(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let out = "";
  for (const b of bytes) {
    const ch = String.fromCharCode(b);
    if (b < 0x80 && UNRESERVED.test(ch)) {
      out += ch;
    } else {
      out += `%${b.toString(16).toUpperCase().padStart(2, "0")}`;
    }
  }
  return out;
}

function decodeSegment(seg: string): string {
  // Preserve encoded slashes so segment boundaries never shift.
  const parts = seg.split(/%2[fF]/);
  return parts
    .map((part) => {
      try {
        return encodeRfc3986(decodeURIComponent(part));
      } catch {
        return part.replace(/%[0-9a-fA-F]{2}/g, (m) => m.toUpperCase());
      }
    })
    .join("%2F");
}

function decodeQueryComponent(raw: string): string {
  const plusAsSpace = raw.replace(/\+/g, " ");
  try {
    return decodeURIComponent(plusAsSpace);
  } catch {
    return plusAsSpace;
  }
}

export function normalizePath(pathname: string): string {
  if (!pathname) return "/";
  return pathname.split("/").map(decodeSegment).join("/");
}

export function normalizeQuery(rawSearch: string): string {
  const stripped = rawSearch.startsWith("?") ? rawSearch.slice(1) : rawSearch;
  if (!stripped) return "";

  const pairs: [string, string][] = [];
  for (const part of stripped.split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    if (eq === -1) {
      pairs.push([decodeQueryComponent(part), ""]);
    } else {
      pairs.push([
        decodeQueryComponent(part.slice(0, eq)),
        decodeQueryComponent(part.slice(eq + 1)),
      ]);
    }
  }

  pairs.sort((a, b) => {
    if (a[0] < b[0]) return -1;
    if (a[0] > b[0]) return 1;
    if (a[1] < b[1]) return -1;
    if (a[1] > b[1]) return 1;
    return 0;
  });

  return pairs
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join("&");
}

export function normalizePathAndQuery(pathAndQuery: string): string {
  const qIdx = pathAndQuery.indexOf("?");
  const rawPath = qIdx === -1 ? pathAndQuery : pathAndQuery.slice(0, qIdx);
  const rawSearch = qIdx === -1 ? "" : pathAndQuery.slice(qIdx);
  const normPath = normalizePath(rawPath);
  const normQuery = normalizeQuery(rawSearch);
  return normQuery ? `${normPath}?${normQuery}` : normPath;
}

export function normalizeRequestKey(method: string, pathAndQuery: string): string {
  return `${method.toUpperCase()} ${normalizePathAndQuery(pathAndQuery)}`;
}

export function normalizeDirectKey(method: string, rawUrl: string): string {
  const parsed = new URL(rawUrl);
  const pathAndQuery = `${parsed.pathname}${parsed.search}`;
  return `${method.toUpperCase()} ${parsed.origin.toLowerCase()}${normalizePathAndQuery(pathAndQuery)}`;
}
