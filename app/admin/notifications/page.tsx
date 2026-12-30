"use client";

import { useEffect, useState } from "react";

type NotifLog = {
  id: string;
  recipient: string | null;
  channel: string;
  body: string;
  status: string;
  error: string | null;
  createdAt: string;
  user: { name: string | null; email: string };
};

const STATUS_WORDS: Record<string, string> = {
  sent: "Sent",
  delivered: "Delivered",
  queued: "Waiting",
  failed: "Not sent",
  blocked: "Not sent",
  opted_out: "Messages turned off",
};
const CHANNEL_WORDS: Record<string, string> = { sms: "Text message", email: "Email", in_app: "In the app", push: "Phone alert" };

export default function AdminNotificationsPage() {
  const [logs, setLogs] = useState<NotifLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetch("/api/admin/notifications")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("not loaded"))))
      .then((d) => setLogs(d.logs || []))
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Sent notices</h1>
        <p className="text-sm text-[var(--ll-text-muted)] mt-1">Text messages and emails to parents, newest first</p>
      </div>

      {loading ? (
        <div className="space-y-2">{[1, 2, 3].map((i) => <div key={i} className="h-14 rounded-xl bg-[var(--ll-surface)]/50 animate-pulse" />)}</div>
      ) : failed ? (
        <p role="alert" className="text-sm text-[var(--ll-text)]">The notices could not be loaded. Please try again.</p>
      ) : logs.length === 0 ? (
        <div className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-8 text-center">
          <p className="text-[var(--ll-text-muted)]">No notifications sent yet.</p>
        </div>
      ) : (
        <div className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--ll-border)] text-xs text-[var(--ll-text-muted)]">
                <th className="px-4 py-3 text-left">Person</th>
                <th className="px-4 py-3 text-left">Status</th>
                <th className="px-4 py-3 text-left">Phone or email</th>
                <th className="px-4 py-3 text-left">How</th>
                <th className="px-4 py-3 text-left">Time</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id} className="border-b border-[var(--ll-border)]/50">
                  <td className="px-4 py-3 text-[var(--ll-text)]">{l.user?.name || l.user?.email || "Unknown"}</td>
                  <td className="px-4 py-3">
                    <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs ${["sent", "delivered"].includes(l.status) ? "bg-green-500/20 text-[var(--ll-text)]" : ["queued", "opted_out"].includes(l.status) ? "bg-[var(--ll-surface)] text-[var(--ll-text)]" : "bg-red-500/20 text-[var(--ll-danger)]"}`}>
                      {STATUS_WORDS[l.status] ?? "Not known"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-[var(--ll-text-muted)] font-mono text-xs">{l.recipient ?? "—"}</td>
                  <td className="px-4 py-3 text-[var(--ll-text-muted)]">{CHANNEL_WORDS[l.channel] ?? l.channel}</td>
                  <td className="px-4 py-3 text-xs text-[var(--ll-text-faint)]">{new Date(l.createdAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
