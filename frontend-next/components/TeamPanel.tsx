"use client";

import { useCallback, useEffect, useState } from "react";
import { Copy, Users } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { ApiError, fetchUsers, resetUserPassword, updateUser, type ManagedUser } from "@/lib/api";
import type { AgencyOption } from "@/lib/types";

// Admin team list on the Access page: change a person's role or agency,
// deactivate or reactivate them, or issue a temporary password. Every change
// signs that person out everywhere (the backend revokes their tokens). The
// backend refuses to demote or deactivate the last active admin.

const GLASS =
  "rounded-2xl border border-[#8ea8ff]/20 bg-[#0c1328]/80 text-[#eef1ff] shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-xl";
const SELECT = "h-8 rounded-lg border border-[#8ea8ff]/25 bg-[#070c1c]/60 px-2 text-xs text-[#eef1ff]";
const ROLES: ManagedUser["role"][] = ["ADMIN", "OPERATOR", "VIEWER"];

export default function TeamPanel({ agencies }: { agencies: AgencyOption[] }) {
  const { token, user } = useAuth();
  const [users, setUsers] = useState<ManagedUser[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ email: string; password: string } | null>(null);

  const load = useCallback(() => {
    fetchUsers(token).then(setUsers).catch(() => setMessage("Couldn't load the team."));
  }, [token]);
  useEffect(load, [load]);

  async function change(u: ManagedUser, patch: Parameters<typeof updateUser>[2], confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusyId(u.id);
    setMessage(null);
    try {
      const updated = await updateUser(token, u.id, patch);
      setUsers((prev) => prev?.map((x) => (x.id === u.id ? updated : x)) ?? null);
    } catch (err) {
      setMessage(err instanceof ApiError && err.status === 422 ? err.message : "Couldn't save that change.");
    } finally {
      setBusyId(null);
    }
  }

  async function reset(u: ManagedUser) {
    if (!window.confirm(`Issue a temporary password for ${u.email}? Their current password stops working.`)) return;
    setBusyId(u.id);
    setMessage(null);
    try {
      const out = await resetUserPassword(token, u.id);
      setIssued({ email: out.email, password: out.temporary_password });
      load();
    } catch {
      setMessage("Couldn't reset that password.");
    } finally {
      setBusyId(null);
    }
  }

  const me = user?.username?.toLowerCase();

  return (
    <section className={`${GLASS} mt-4 p-4`}>
      <h2 className="mb-1 flex items-center gap-1.5 text-[13px] font-semibold">
        <Users size={14} /> Team <span className="font-mono text-[#6f7ba3]">{users?.length ?? 0}</span>
      </h2>
      <p className="mb-3 text-[11px] text-[#a9b4d6]">Any change here signs that person out on every device.</p>
      {issued && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-[#facc15]/40 bg-[#facc15]/10 px-3 py-2 text-xs">
          <span className="flex-1">
            Temporary password for <b>{issued.email}</b>, shown once:{" "}
            <code className="font-mono">{issued.password}</code>
          </span>
          <button
            type="button"
            onClick={() => navigator.clipboard?.writeText(issued.password).catch(() => undefined)}
            className="inline-flex items-center gap-1 rounded-md border border-[#facc15]/40 px-2 py-0.5"
          >
            <Copy size={12} /> Copy
          </button>
          <button type="button" onClick={() => setIssued(null)} className="text-[#a9b4d6] hover:text-[#eef1ff]">
            Done
          </button>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-[#8ea8ff]/12 text-left text-[10px] uppercase tracking-[0.12em] text-[#6f7ba3]">
              <th className="px-2 py-2 font-semibold">Person</th>
              <th className="px-2 py-2 font-semibold">Role</th>
              <th className="px-2 py-2 font-semibold">Agency</th>
              <th className="px-2 py-2 font-semibold">Status</th>
              <th className="px-2 py-2 font-semibold" />
            </tr>
          </thead>
          <tbody>
            {users?.map((u) => {
              const self = u.email.toLowerCase() === me;
              const busy = busyId === u.id;
              return (
                <tr key={u.id} className="border-b border-[#8ea8ff]/7 last:border-0">
                  <td className="px-2 py-2">
                    <span className="font-semibold">{u.email}</span>
                    {self && <span className="ml-1 text-[10px] text-[#6f7ba3]">(you)</span>}
                    {u.must_change_password && (
                      <span className="block text-[10px] text-[#facc15]">must change password</span>
                    )}
                  </td>
                  <td className="px-2 py-2">
                    <select
                      aria-label={`Role for ${u.email}`}
                      value={u.role}
                      disabled={busy || self}
                      onChange={(e) => change(u, { role: e.target.value as ManagedUser["role"] })}
                      className={SELECT}
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r.toLowerCase()}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2">
                    <select
                      aria-label={`Agency for ${u.email}`}
                      value={u.agency_id}
                      disabled={busy || agencies.length === 0}
                      onChange={(e) => change(u, { agency_id: e.target.value })}
                      className={SELECT}
                    >
                      {!agencies.some((a) => a.id === u.agency_id) && (
                        <option value={u.agency_id}>{u.agency_name ?? u.agency_id}</option>
                      )}
                      {agencies.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2">
                    <span className={u.is_active ? "text-[#4ade80]" : "text-[#f87171]"}>
                      {u.is_active ? "active" : "deactivated"}
                    </span>
                  </td>
                  <td className="px-2 py-2 text-right whitespace-nowrap">
                    {!self && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          change(
                            u,
                            { is_active: !u.is_active },
                            u.is_active ? `Deactivate ${u.email}? They are signed out at once.` : undefined
                          )
                        }
                        className="mr-1.5 rounded-md border border-[#8ea8ff]/25 px-2 py-0.5 text-[11px] text-[#a9b4d6] hover:text-[#eef1ff] disabled:opacity-50"
                      >
                        {u.is_active ? "Deactivate" : "Reactivate"}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy || self}
                      onClick={() => reset(u)}
                      className="rounded-md border border-[#8ea8ff]/25 px-2 py-0.5 text-[11px] text-[#a9b4d6] hover:text-[#eef1ff] disabled:opacity-50"
                    >
                      Reset password
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {message && (
        <p role="alert" className="mt-2 text-[11px] text-[#fca5a5]">
          {message}
        </p>
      )}
    </section>
  );
}
