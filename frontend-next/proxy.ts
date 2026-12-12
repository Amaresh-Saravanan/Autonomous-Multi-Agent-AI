import { NextResponse, type NextRequest } from "next/server";

// Content Security Policy with a fresh nonce per page view (Next.js CSP
// guide, OWASP CSP cheat sheet). Scripts run only if Next.js or our layout
// stamped them with this nonce; 'strict-dynamic' lets those load their own
// chunks. Styles keep 'unsafe-inline' because React style attributes and the
// map library set inline styles; that can't run code, only restyle.
const API_BASE = (process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8001").replace(/\/+$/, "");

function origins(): string[] {
  const out = new Set<string>(["https://basemaps.cartocdn.com", "https://*.basemaps.cartocdn.com"]);
  for (const raw of [API_BASE, process.env.NEXT_PUBLIC_MAP_STYLE_URL]) {
    if (!raw) continue;
    try {
      const u = new URL(raw);
      out.add(u.origin);
      if (raw === API_BASE) out.add(`${u.protocol === "https:" ? "wss:" : "ws:"}//${u.host}`);
    } catch {
      // a malformed value adds nothing
    }
  }
  return [...out];
}

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV === "development";
  const remote = origins().join(" ");
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' blob: data: ${remote}`,
    "font-src 'self' data:",
    `connect-src 'self' ${remote}${isDev ? " ws: http://localhost:*" : ""}`,
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|maplibre-gl-).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
