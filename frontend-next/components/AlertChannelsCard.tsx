"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Bell, Trash2 } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import {
  addChannel,
  ApiError,
  fetchAgencies,
  fetchChannels,
  removeChannel,
  setChannelEnabled,
  type AlertChannel,
} from "@/lib/api";
import type { AgencyOption } from "@/lib/types";

// Where an agency's alerts go besides the console (email addresses and
// webhooks). Operators see their own agency's list; admins can pick any
// agency and add, pause or remove destinations. Addresses come back masked,
// and a webhook must be a public https URL (the backend checks it).

const GLASS =
  "rounded-2xl border border-[#8ea8ff]/20 bg-[#0c1328]/80 p-5 text-[#eef1ff] shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl";

export default function AlertChannelsCard() {
  const { token, user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [agencies, setAgencies] = useState<AgencyOption[]>([]);
  const [agencyId, setAgencyId] = useState<string>("");
  const [channels, setChannels] = useState<AlertChannel[] | null>(null);
  const [kind, setKind] = useState<"email" | "webhook">("email");
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isAdmin) fetchAgencies(token).then(setAgencies).catch(() => setAgencies([]));
  }, [token, isAdmin]);

  const load = useCallback(() => {
    fetchChannels(token, agencyId || undefined)
      .then(setChannels)
      .catch(() => setChannels([]));
  }, [token, agencyId]);

  useEffect(load, [load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    const agency = agencyId || channels?.[0]?.agency_id;
    if (!agency || !target.trim()) {
      setMessage(agencyId || channels?.length ? "Enter an address." : "Pick the agency first, then enter an address.");
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await addChannel(token, { agency_id: agency, channel: kind, target: target.trim() });
      setTarget("");
      load();
    } catch (err) {
      setMessage(err instanceof ApiError && err.status === 422 ? err.message : "Couldn't add that destination.");
    } finally {
      setBusy(false);
    }
  }

  async function toggle(ch: AlertChannel) {
    setBusy(true);
    try {
      const updated = await setChannelEnabled(token, ch.id, !ch.enabled);
      setChannels((prev) => prev?.map((c) => (c.id === ch.id ? updated : c)) ?? null);
    } catch {
      setMessage("Couldn't change that destination.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(ch: AlertChannel) {
    setBusy(true);
    try {
      await removeChannel(token, ch.id);
      setChannels((prev) => prev?.filter((c) => c.id !== ch.id) ?? null);
    } catch {
      setMessage("Couldn't remove that destination.");
    } finally {
      setBusy(false);
    }
  }

  if (user?.role === "viewer") return null;

  return (
    <section className={GLASS}>
      <h2 className="mb-1 flex items-center gap-1.5 text-sm font-semibold">
        <Bell size={14} /> Alert destinations
      </h2>
      <p className="mb-3 text-xs text-[#a9b4d6]">
        Alerts always show in the console. These email addresses and webhooks get them too.
      </p>
      {isAdmin && agencies.length > 0 && (
        <label className="mb-3 flex items-center gap-2 text-xs text-[#a9b4d6]">
          Agency
          <select
            value={agencyId}
            onChange={(e) => setAgencyId(e.target.value)}
            className="h-8 flex-1 rounded-lg border border-[#8ea8ff]/30 bg-[#0c1328] px-2 text-[12px] text-[#eef1ff]"
          >
            <option value="">My agency</option>
            {agencies.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <ul className="mb-3 flex flex-col gap-1.5">
        {channels?.map((ch) => (
          <li key={ch.id} className="flex items-center gap-2 rounded-lg bg-white/5 px-3 py-2 text-[12px]">
            <span className="w-16 text-[10px] font-semibold uppercase text-[#6f7ba3]">{ch.channel}</span>
            <span className={`flex-1 truncate font-mono ${ch.enabled ? "" : "text-[#6f7ba3] line-through"}`}>
              {ch.target_masked}
            </span>
            {isAdmin && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => toggle(ch)}
                  className="rounded-md border border-[#8ea8ff]/25 px-2 py-0.5 text-[11px] text-[#a9b4d6] hover:text-[#eef1ff] disabled:opacity-50"
                >
                  {ch.enabled ? "Pause" : "Resume"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => remove(ch)}
                  aria-label={`Remove ${ch.target_masked}`}
                  className="text-[#fca5a5] hover:text-[#f87171] disabled:opacity-50"
                >
                  <Trash2 size={14} />
                </button>
              </>
            )}
          </li>
        ))}
        {channels?.length === 0 && <li className="text-xs text-[#6f7ba3]">No email or webhook destinations yet.</li>}
      </ul>
      {isAdmin && (
        <form onSubmit={add} className="flex flex-wrap gap-2">
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as "email" | "webhook")}
            aria-label="Destination type"
            className="h-9 rounded-lg border border-[#8ea8ff]/30 bg-[#0c1328] px-2 text-[12px]"
          >
            <option value="email">Email</option>
            <option value="webhook">Webhook</option>
          </select>
          <input
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            type={kind === "email" ? "email" : "url"}
            maxLength={500}
            placeholder={kind === "email" ? "duty.officer@agency.org" : "https://hooks.example.com/..."}
            aria-label={kind === "email" ? "Email address" : "Webhook URL"}
            className="h-9 min-w-0 flex-1 rounded-lg border border-[#8ea8ff]/30 bg-[#0c1328] px-2 text-[12px]"
          />
          <button
            type="submit"
            disabled={busy}
            className="h-9 rounded-lg bg-[#8ea8ff] px-3 text-[12px] font-semibold text-[#0b1640] disabled:opacity-50"
          >
            Add
          </button>
        </form>
      )}
      {message && (
        <p role="alert" className="mt-2 text-[11px] text-[#fca5a5]">
          {message}
        </p>
      )}
    </section>
  );
}
