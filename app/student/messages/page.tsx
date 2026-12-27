"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useVisibleInterval } from "@/lib/hooks/useVisibleInterval";
import { Paperclip } from "lucide-react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

type MessageItem = {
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
};

type Thread = {
  threadKey: string;
  otherId: string;
  otherName: string;
  lastMessage: { body: string; createdAt: string } | null;
  unreadCount: number;
  nextCursor: string | null;
  messages: MessageItem[];
};

type Teacher = {
  teacherId: string;
  teacherName: string;
  subject: string | null;
};

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return new Date(iso).toLocaleDateString("en-LR", { month: "short", day: "numeric" });
}

function AttachmentPreview({
  url,
  name,
  type,
}: {
  url: string;
  name: string | null;
  type: string | null;
}) {
  if (type?.startsWith("image/")) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="block mt-2">
        <img src={url} alt={name ?? "Attached picture"} className="max-w-[200px] rounded-lg object-cover" />
      </a>
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="pdv2-action mt-2"
    >
      <Paperclip aria-hidden="true" size={18} />
      {name ?? "Attachment"}
    </a>
  );
}

export default function StudentMessagesPage() {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [activeThreadKey, setActiveThreadKey] = useState<string | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [selectedTeacherId, setSelectedTeacherId] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [unreadTotal, setUnreadTotal] = useState(0);
  const [pendingAttachment, setPendingAttachment] = useState<{ url: string; name: string; type: string } | null>(null);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [confirmRetract, setConfirmRetract] = useState<string | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadThreads = useCallback(async () => {
    try {
      const res = await fetch("/api/student/messages", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      setThreads(Array.isArray(data.threads) ? data.threads : []);
      const total = (data.threads as Thread[]).reduce((sum, t) => sum + t.unreadCount, 0);
      setUnreadTotal(total);
    } catch {
      // silent
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadThreads();
    fetch("/api/student/my-teachers", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => { if (Array.isArray(d)) setTeachers(d); })
      .catch(() => null);
  }, [loadThreads]);

  // 15s poll on active thread
  // Paused while hidden/offline so a backgrounded phone spends no data.
  useVisibleInterval(() => { loadThreads(); }, activeThreadKey ? 15_000 : null);

  const activeThread = threads.find((t) => t.threadKey === activeThreadKey) ?? threads[0] ?? null;

  useEffect(() => {
    if (!activeThread && threads[0]) setActiveThreadKey(threads[0].threadKey);
  }, [activeThread, threads]);

  const myUserId = activeThread?.messages.find((m) => m.senderRole === "STUDENT")?.fromUserId ?? null;

  async function loadEarlierMessages() {
    if (!activeThread?.nextCursor) return;
    setLoadingEarlier(true);
    try {
      const res = await fetch(
        `/api/student/messages?threadKey=${encodeURIComponent(activeThread.threadKey)}&before=${encodeURIComponent(activeThread.nextCursor)}`,
        { cache: "no-store" }
      );
      if (!res.ok) return;
      const data = await res.json();
      const older: MessageItem[] = Array.isArray(data.messages) ? data.messages : [];
      setThreads((prev) =>
        prev.map((t) =>
          t.threadKey === activeThread.threadKey
            ? { ...t, messages: [...older, ...t.messages], nextCursor: data.nextCursor ?? null }
            : t
        )
      );
    } finally {
      setLoadingEarlier(false);
    }
  }

  async function handleAttachmentPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAttachment(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/messages/upload-attachment", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Upload failed");
      setPendingAttachment({ url: data.url, name: data.name, type: data.type });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setUploadingAttachment(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleSend(teacherId?: string) {
    const toTeacher = teacherId ?? activeThread?.otherId;
    if (!toTeacher || !draft.trim()) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/student/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teacherId: toTeacher,
          body: draft.trim(),
          attachmentUrl: pendingAttachment?.url ?? null,
          attachmentName: pendingAttachment?.name ?? null,
          attachmentType: pendingAttachment?.type ?? null,
        }),
      });
      const data = await res.json();
      if (res.status === 429) { setError("Daily message limit reached. Try tomorrow."); return; }
      if (!res.ok) throw new Error(data.error ?? "Unable to send message");
      setDraft("");
      setPendingAttachment(null);
      setComposeOpen(false);
      await loadThreads();
      if (data.threadKey) setActiveThreadKey(data.threadKey);
    } catch (err: any) {
      setError(err?.message ?? "Unable to send message");
    } finally {
      setSending(false);
    }
  }

  async function handleRetract(messageId: string) {
    try {
      const res = await fetch(`/api/student/messages/${messageId}`, { method: "DELETE" });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error ?? "Failed to retract");
      }
      setConfirmRetract(null);
      await loadThreads();
    } catch (err: any) {
      setError(err.message);
    }
  }

  const close = () => { setComposeOpen(false); setError(null); setPendingAttachment(null); };
  const attached = pendingAttachment && <p className="pages-note pages-top"><span>{pendingAttachment.name}</span>
    <button type="button" className="pdv2-action" onClick={() => setPendingAttachment(null)}>Remove file</button></p>;
  const attach = <><button type="button" className="pdv2-action" onClick={() => fileInputRef.current?.click()} disabled={uploadingAttachment}>
    <Paperclip aria-hidden="true" size={18} />{uploadingAttachment ? "Uploading…" : "Attach a file"}</button>
    <input ref={fileInputRef} type="file" accept="image/*,.pdf" className="hidden" onChange={handleAttachmentPick} aria-label="Attach a picture or PDF" /></>;

  return (
    <main className="home" aria-labelledby="messages-heading">
      <header className="home-top"><div><h1 id="messages-heading">Messages</h1>{unreadTotal > 0 && <p>{unreadTotal} unread</p>}</div>
        <InteractiveButton primary onClick={() => { setComposeOpen(true); setDraft(""); setError(null); setPendingAttachment(null); }}>New message</InteractiveButton></header>

      {composeOpen ? (
        <section className="home-panel msg-form" aria-labelledby="messages-new">
          <h2 id="messages-new">New message</h2>
          <label>To<select value={selectedTeacherId} onChange={(e) => setSelectedTeacherId(e.target.value)}>
            <option value="">Choose a teacher</option>
            {teachers.map((t) => <option key={t.teacherId} value={t.teacherId}>{t.teacherName}{t.subject ? ` (${t.subject.replace(/_/g, " ")})` : ""}</option>)}
          </select></label>
          <label>Your message<textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={4} /></label>
          {attached}
          {error && <p className="home-late" role="alert">{error}</p>}
          <div className="pages-links">
            <InteractiveButton primary onClick={() => handleSend(selectedTeacherId)} disabled={sending || !selectedTeacherId || !draft.trim()}>{sending ? "Sending…" : "Send"}</InteractiveButton>
            {attach}<InteractiveButton onClick={close}>Cancel</InteractiveButton>
          </div>
        </section>
      ) : loading ? <p className="home-panel" role="status">Loading your messages…</p>
        : threads.length === 0 ? <div className="home-panel">{error ? <p className="home-late" role="alert">{error}</p> : <p>No messages yet. Choose New message to write to your teacher.</p>}</div>
        : <div className="msg-grid">
          <ul className="pages-list" aria-label="People">{threads.map((thread) => <li key={thread.threadKey}>
            <button type="button" className="msg-person" aria-current={activeThread?.threadKey === thread.threadKey ? "true" : undefined} onClick={() => { setActiveThreadKey(thread.threadKey); setError(null); }}>
              <b>{thread.otherName}</b>
              {thread.lastMessage && <span className="msg-last">{thread.lastMessage.body}</span>}
              <small>{thread.lastMessage ? timeAgo(thread.lastMessage.createdAt) : ""}{thread.unreadCount > 0 && <b> {thread.unreadCount} unread</b>}</small>
            </button></li>)}</ul>

          <section className="home-panel msg-form" aria-labelledby="messages-with">
            <h2 id="messages-with">{activeThread?.otherName}</h2>
            {activeThread?.nextCursor && <InteractiveButton onClick={loadEarlierMessages} disabled={loadingEarlier}>{loadingEarlier ? "Loading…" : "Show earlier messages"}</InteractiveButton>}
            <ol className="msg-talk">{activeThread?.messages.map((msg) => {
              const mine = msg.senderRole === "STUDENT";
              return <li key={msg.id} data-mine={mine || undefined} data-gone={msg.deletedBySender || undefined}>
                <p className="msg-words">{msg.body}</p>
                {!msg.deletedBySender && msg.attachmentUrl && <AttachmentPreview url={msg.attachmentUrl} name={msg.attachmentName} type={msg.attachmentType} />}
                <small>{mine ? "You" : activeThread.otherName}, {timeAgo(msg.createdAt)}{mine && !msg.deletedBySender && (msg.read ? ", read" : ", sent")}</small>
                {mine && !msg.deletedBySender && (confirmRetract === msg.id
                  ? <div className="msg-ask" role="group" aria-label="Take back this message?"><p>Take back this message? Your teacher will see &ldquo;[Message retracted]&rdquo;.</p>
                    <div className="pages-links"><InteractiveButton onClick={() => handleRetract(msg.id)}>Yes, take it back</InteractiveButton><InteractiveButton onClick={() => setConfirmRetract(null)}>Keep it</InteractiveButton></div></div>
                  : <button type="button" className="msg-back" onClick={() => setConfirmRetract(msg.id)}>Take back</button>)}
              </li>;
            })}</ol>
            {error && <p className="home-late" role="alert">{error}</p>}
            {attached}
            <label>Your reply<textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} /></label>
            <div className="pages-links"><InteractiveButton primary onClick={() => handleSend()} disabled={sending || !draft.trim()}>{sending ? "Sending…" : "Send"}</InteractiveButton>{attach}</div>
          </section>
        </div>}
    </main>
  );
}
