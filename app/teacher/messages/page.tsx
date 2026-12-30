"use client";

import { useCallback, useEffect, useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";
import { MessagingCenter } from "@/components/messaging/MessagingCenter";

type StudentThread = {
  threadKey: string;
  otherId: string;
  otherName: string;
  lastMessage: { body: string; createdAt: string } | null;
  unreadCount: number;
  nextCursor: string | null;
  messages: Array<{
    id: string;
    body: string;
    senderRole: string;
    fromUserId: string;
    createdAt: string;
    read: boolean;
    deletedBySender: boolean;
    attachmentUrl: string | null;
    attachmentName: string | null;
    attachmentType: string | null;
  }>;
};

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return new Date(iso).toLocaleDateString("en-LR", { month: "short", day: "numeric" });
}

function StudentMessagesTab() {
  const [threads, setThreads] = useState<StudentThread[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const loadThreads = useCallback(async () => {
    try {
      const res = await fetch("/api/teacher/messages/student-threads", { cache: "no-store" });
      if (!res.ok) throw new Error("messages");
      const data = await res.json();
      const list: StudentThread[] = Array.isArray(data.threads) ? data.threads : [];
      setThreads(list);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadThreads(); }, [loadThreads]);

  const activeThread = threads.find((t) => t.threadKey === activeKey) ?? threads[0] ?? null;
  useEffect(() => {
    if (!activeThread && threads[0]) setActiveKey(threads[0].threadKey);
  }, [activeThread, threads]);

  // 15s poll on active thread
  useEffect(() => {
    if (!activeKey) return;
    const interval = setInterval(() => { loadThreads(); }, 15_000);
    return () => clearInterval(interval);
  }, [activeKey, loadThreads]);

  async function handleReply() {
    if (!activeThread || !draft.trim()) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/teacher/messages/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          threadKey: activeThread.threadKey,
          body: draft.trim(),
          recipientId: activeThread.otherId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Unable to send reply");
      setDraft("");
      await loadThreads();
    } catch (err: any) {
      setError(err?.message ?? "Unable to send reply");
    } finally {
      setSending(false);
    }
  }

  if (loading) return <section className="home-panel" role="status"><p>Loading messages…</p></section>;
  if (failed && threads.length === 0) return <div className="home-unsent" data-problem role="alert"><p>The student messages could not be loaded.</p><InteractiveButton onClick={() => void loadThreads()}>Try again</InteractiveButton></div>;
  if (threads.length === 0) return <section className="home-panel"><p>No student messages yet.</p></section>;

  return (
    <div className="staff-stack">
      {failed && <p role="status">New messages could not load. What you see may be old.</p>}
      <div className="staff-two">
        <nav className="home-panel" aria-label="Conversations">
          <ul className="staff-people">{threads.map((thread) => <li key={thread.threadKey}><button type="button" aria-current={activeThread?.threadKey === thread.threadKey} onClick={() => { setActiveKey(thread.threadKey); setError(null); }}>
            <b>{thread.otherName}{thread.unreadCount > 0 && ` (${thread.unreadCount} new)`}</b>
            {thread.lastMessage && <><small className="staff-short">{thread.lastMessage.body}</small><small>{timeAgo(thread.lastMessage.createdAt)}</small></>}
          </button></li>)}</ul>
        </nav>

        <section className="home-panel" aria-labelledby="talk-heading">
          <h2 id="talk-heading">{activeThread?.otherName}</h2>
          <div role="log" aria-live="polite" aria-label="Message feed" className="staff-talk" tabIndex={0}>
            {activeThread?.messages.map((msg) => <div key={msg.id} data-mine={msg.senderRole === "TEACHER" || undefined} data-gone={msg.deletedBySender || undefined}>
              <small>{msg.senderRole === "TEACHER" ? "You" : activeThread.otherName} · {timeAgo(msg.createdAt)}</small><p>{msg.body}</p>
              {!msg.deletedBySender && msg.attachmentUrl && <a href={msg.attachmentUrl} target="_blank" rel="noopener noreferrer">
                {msg.attachmentType?.startsWith("image/") ? <img src={msg.attachmentUrl} alt={msg.attachmentName ?? "Picture sent with the message"} /> : msg.attachmentName ?? "Attachment"}
              </a>}
            </div>)}
          </div>
          <form className="staff-form" onSubmit={(event) => { event.preventDefault(); void handleReply(); }}>
            <label className="staff-field">Your reply<textarea rows={3} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Write a reply…" /></label>
            {error && <div className="home-unsent" data-problem role="alert"><p>{error}</p></div>}
            <div className="staff-buttons"><InteractiveButton primary type="submit" disabled={sending || !draft.trim()}>{sending ? "Sending..." : "Send"}</InteractiveButton></div>
          </form>
        </section>
      </div>
    </div>
  );
}

export default function TeacherMessagesPage() {
  const [tab, setTab] = useState<"guardian" | "student">("guardian");
  const [studentUnread, setStudentUnread] = useState(0);

  useEffect(() => {
    fetch("/api/teacher/messages/student-threads", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d?.threads) {
          setStudentUnread((d.threads as StudentThread[]).reduce((sum: number, t) => sum + t.unreadCount, 0));
        }
      })
      .catch(() => null);
  }, []);

  return (
    <div className="home">
      <header className="home-top"><h1>Messages</h1></header>
      <div className="staff-tools" role="group" aria-label="Whose messages">
        <InteractiveButton aria-pressed={tab === "guardian"} onClick={() => setTab("guardian")}>Guardian Messages</InteractiveButton>
        <InteractiveButton aria-pressed={tab === "student"} onClick={() => setTab("student")}>Student Messages{studentUnread > 0 && ` (${studentUnread} new)`}</InteractiveButton>
      </div>
      {tab === "guardian" ? <MessagingCenter role="teacher" emptyState="No guardian messages yet." /> : <StudentMessagesTab />}
    </div>
  );
}
