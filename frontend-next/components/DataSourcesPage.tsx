"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  POLL_SOURCES,
  fetchPollStatus,
  triggerPoll,
  type PollResult,
  type PollSource,
  type PollStatusMap,
} from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

const SOURCE_INFO: Record<PollSource, { label: string; feed: string; color: string }> = {
  open_meteo: { label: "Open-Meteo", feed: "Weather forecasts for configured points", color: "#3B82F6" },
  usgs: { label: "USGS", feed: "Earthquakes inside the configured bounding box", color: "#F97316" },
  gdacs: { label: "GDACS", feed: "Global disaster alerts (floods, cyclones, quakes)", color: "#A855F7" },
};

const REFRESH_MS = 30_000;

type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; status: PollStatusMap }
  | { kind: "offline" }
  | { kind: "forbidden" }
  | { kind: "error"; message: string };

function describeError(err: unknown): LoadState {
  if (err instanceof ApiError) {
    if (err.status === 0) return { kind: "offline" };
    if (err.status === 403) return { kind: "forbidden" };
    return { kind: "error", message: `Backend returned ${err.status}.` };
  }
  return { kind: "error", message: "Unexpected error while loading poll status." };
}

// Real poll status from GET /api/v1/ingestion/poll/status, with a manual
// "Poll now" per source (POST /api/v1/ingestion/poll/{source}). Both are
// ADMIN-only on the backend.
export default function DataSourcesPage() {
  const { token, user } = useAuth();
  // Both poll endpoints are ADMIN-only on the backend; skip the request (and
  // the "Run now" button) for everyone else rather than showing a 403.
  const isAdmin = user?.role === "admin";
  const [loaded, setState] = useState<LoadState>({ kind: "loading" });
  const state: LoadState = isAdmin ? loaded : { kind: "forbidden" };
  const [running, setRunning] = useState<PollSource | null>(null);
  const [lastResult, setLastResult] = useState<{ source: PollSource; result?: PollResult; error?: string } | null>(
    null
  );

  const load = useCallback(
    () =>
      fetchPollStatus(token).then(
        (status) => setState({ kind: "ready", status }),
        (err) => setState(describeError(err))
      ),
    [token]
  );

  useEffect(() => {
    if (!isAdmin) return;
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => clearInterval(id);
  }, [load, isAdmin]);

  async function pollNow(source: PollSource) {
    setRunning(source);
    try {
      const result = await triggerPoll(token, source);
      setLastResult({ source, result });
    } catch (err) {
      const s = describeError(err);
      setLastResult({
        source,
        error:
          s.kind === "offline"
            ? "Backend unreachable."
            : s.kind === "forbidden"
              ? "Admin role required."
              : s.kind === "error"
                ? s.message
                : "Poll failed.",
      });
    } finally {
      setRunning(null);
      load();
    }
  }

  return (
    <div className="h-full overflow-y-auto p-console-lg">
      <div className="mb-console-md flex items-center justify-between gap-console-md">
        <h1 className="font-console-display-header text-console-display-header uppercase tracking-wider text-console-on-surface">
          Data Sources
        </h1>
        {isAdmin && (
          <button
            type="button"
            onClick={load}
            className="rounded-md border border-console-outline-variant/40 px-3 py-1 font-console-label-caps text-[10px] uppercase text-console-on-surface-variant hover:text-console-on-surface"
          >
            Refresh
          </button>
        )}
      </div>
      <p className="mb-console-md font-console-body-sm text-console-body-sm text-console-on-surface-variant">
        Background pollers that pull public hazard feeds into the ingestion pipeline. Status is kept in the
        backend&apos;s memory and resets when it restarts.
      </p>

      {state.kind === "loading" && <Notice>Loading poll status…</Notice>}
      {state.kind === "offline" && (
        <Notice tone="error">
          Backend offline. Could not reach the API, so poll status is unavailable. Check that backend-v2 is running
          and NEXT_PUBLIC_API_BASE points at it.
        </Notice>
      )}
      {state.kind === "forbidden" && (
        <Notice>Admin role required. Poll status and manual runs are restricted to administrators.</Notice>
      )}
      {state.kind === "error" && <Notice tone="error">{state.message}</Notice>}

      {state.kind === "ready" && (
        <div className="grid grid-cols-1 gap-console-md md:grid-cols-3">
          {POLL_SOURCES.map((source) => {
            const info = SOURCE_INFO[source];
            const entry = state.status[source];
            const failed = Boolean(entry?.last_error);
            const result = lastResult?.source === source ? lastResult : null;
            return (
              <div
                key={source}
                className="flex flex-col rounded-xl border border-console-outline-variant/40 bg-console-surface/80 p-console-md shadow-lg backdrop-blur-xl"
              >
                <div className="flex items-center justify-between">
                  <span
                    className="font-console-data-tabular text-console-data-tabular font-semibold"
                    style={{ color: info.color }}
                  >
                    {info.label}
                  </span>
                  <StatusPill entry={entry} />
                </div>
                <p className="mt-1 font-console-body-sm text-[11px] text-console-on-surface-variant">{info.feed}</p>

                <dl className="mt-console-sm grid grid-cols-2 gap-y-1 font-console-data-tabular text-[10px]">
                  <dt className="text-console-outline">Last run</dt>
                  <dd className="text-console-on-surface-variant">
                    {entry?.last_run ? new Date(entry.last_run).toLocaleString() : "Never"}
                  </dd>
                  <dt className="text-console-outline">Ingested</dt>
                  <dd className="text-console-on-surface-variant">{entry ? entry.last_count : "—"}</dd>
                </dl>
                {failed && (
                  <p className="mt-console-sm break-words font-console-data-tabular text-[10px] text-[var(--sev-critical)]">
                    {entry?.last_error}
                  </p>
                )}

                {result?.result && (
                  <p className="mt-console-sm font-console-data-tabular text-[10px] text-console-on-surface-variant">
                    Fetched {result.result.fetched} · ingested {result.result.ingested} · duplicates{" "}
                    {result.result.skipped_duplicate}
                    {result.result.error ? ` · error: ${result.result.error}` : ""}
                  </p>
                )}
                {result?.error && (
                  <p className="mt-console-sm font-console-data-tabular text-[10px] text-[var(--sev-critical)]">
                    {result.error}
                  </p>
                )}

                {isAdmin && (
                  <div className="mt-auto pt-console-sm">
                    <button
                      type="button"
                      disabled={running !== null}
                      onClick={() => pollNow(source)}
                      className="rounded-md bg-console-primary/15 px-3 py-1 font-console-label-caps text-[10px] uppercase text-console-primary hover:bg-console-primary/25 disabled:opacity-50"
                    >
                      {running === source ? "Running…" : "Run now"}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function StatusPill({ entry }: { entry: PollStatusMap[PollSource] }) {
  const [label, color] = !entry
    ? ["Not run", "var(--color-console-outline)"]
    : entry.last_error
      ? ["Error", "var(--sev-critical)"]
      : ["OK", "var(--sev-low)"];
  return (
    <span
      className="flex items-center gap-1 font-console-label-caps text-[9px] font-bold uppercase"
      style={{ color }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
      {label}
    </span>
  );
}

function Notice({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "error" }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`rounded-xl border p-console-md font-console-body-sm text-[12px] ${
        tone === "error"
          ? "border-[var(--sev-critical)]/40 text-console-on-surface"
          : "border-console-outline-variant/40 text-console-on-surface-variant"
      }`}
    >
      {children}
    </div>
  );
}
