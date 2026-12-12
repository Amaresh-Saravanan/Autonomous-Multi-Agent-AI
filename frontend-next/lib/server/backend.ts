import "server-only";

// Server-side helpers for the same-origin proxy routes under app/api/*.
// Device credentials live in server env only (never NEXT_PUBLIC_*), so they
// are not shipped to browsers.

export const BACKEND_URL = (
  process.env.BACKEND_URL ??
  process.env.NEXT_PUBLIC_API_BASE ??
  "http://localhost:8001"
).replace(/\/+$/, "");

export function deviceHeaders(prefix: "CITIZEN" | "DEMO_IOT"): Record<string, string> | null {
  const id = process.env[`${prefix}_DEVICE_ID`] ?? (prefix === "CITIZEN" ? "citizen-default" : "iot-default");
  const secret = process.env[`${prefix}_DEVICE_SECRET`];
  if (!secret) return null;
  return { "X-Device-Id": id, "X-Device-Secret": secret };
}

// The leftmost X-Forwarded-For entry is whatever the client sent, so a
// spoofed header would give every request a fresh rate-limit bucket. Vercel
// sets x-vercel-forwarded-for / x-real-ip itself; elsewhere the rightmost
// entry is the one the nearest proxy added.
export function clientIp(request: Request): string {
  const h = request.headers;
  const direct = h.get("x-vercel-forwarded-for") ?? h.get("x-real-ip");
  if (direct) return direct.split(",")[0].trim() || "unknown";
  const fwd = h.get("x-forwarded-for");
  return (fwd ? fwd.split(",").pop()?.trim() : "") || "unknown";
}

// Same-origin JSON only (OWASP CSRF cheat sheet: verify origin with standard
// headers, plus a non-simple content type). Blocks another site's page from
// posting forms here with the visitor's IP. Returns a response to send back,
// or null when the request may go on.
export function rejectCrossSite(request: Request, maxBytes = 8_192): Response | null {
  const h = request.headers;
  const fetchSite = h.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return json({ error: "forbidden" }, 403);
  const origin = h.get("origin");
  if (origin) {
    const host = h.get("x-forwarded-host") ?? h.get("host");
    let originHost = "";
    try {
      originHost = new URL(origin).host;
    } catch {
      return json({ error: "forbidden" }, 403);
    }
    if (!host || originHost !== host.split(",")[0].trim()) return json({ error: "forbidden" }, 403);
  }
  const type = (h.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return json({ error: "unsupported_media_type" }, 415);
  const length = Number(h.get("content-length") ?? "0");
  if (length > maxBytes) return json({ error: "payload_too_large" }, 413);
  return null;
}

// Best-effort per-instance sliding-window limiter. It blunts abuse of the
// public citizen endpoints; for multi-instance deployments put a shared
// limiter (CDN / gateway) in front as well.
const hits = new Map<string, number[]>();

export function rateLimited(key: string, limit: number, windowMs = 60_000): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
  }
  return false;
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function readJson(request: Request, maxBytes = 8_192): Promise<Record<string, unknown> | null> {
  // Read at most maxBytes, so a body sent without Content-Length can't make
  // the function buffer megabytes before the size check.
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  const text = new TextDecoder().decode(bytes);
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
