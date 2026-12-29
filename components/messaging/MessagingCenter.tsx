"use client";

import { useEffect, useMemo, useState } from "react";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

type MessageRole = "guardian" | "teacher";

type MessageRecord = {
  messageId: string;
  guardianId: string;
  teacherId: string;
  studentId: string;
  guardianName: string;
  teacherName: string;
  studentName: string;
  subject: string | null;
  fromRole: MessageRole;
  fromName: string;
  body: string;
  sentAt: string;
  read: boolean;
};

type MessagingCenterProps = {
  role: MessageRole;
  emptyState: string;
};

type ThreadRecord = {
  id: string;
  guardianId: string;
  teacherId: string;
  studentId: string;
  guardianName: string;
  teacherName: string;
  studentName: string;
  subject: string | null;
  messages: MessageRecord[];
};

function formatTimestamp(value: string) {
  return new Date(value).toLocaleString("en-LR", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function buildThreads(messages: MessageRecord[]) {
  const grouped = new Map<string, ThreadRecord>();

  for (const message of messages) {
    const key = `${message.teacherId}:${message.guardianId}:${message.studentId}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.messages.push(message);
      continue;
    }

    grouped.set(key, {
      id: key,
      guardianId: message.guardianId,
      teacherId: message.teacherId,
      studentId: message.studentId,
      guardianName: message.guardianName,
      teacherName: message.teacherName,
      studentName: message.studentName,
      subject: message.subject,
      messages: [message],
    });
  }

  return Array.from(grouped.values())
    .map((thread) => ({
      ...thread,
      messages: thread.messages.sort(
        (left, right) => new Date(left.sentAt).getTime() - new Date(right.sentAt).getTime()
      ),
    }))
    .sort((left, right) => {
      const leftTime = left.messages[left.messages.length - 1]?.sentAt ?? "";
      const rightTime = right.messages[right.messages.length - 1]?.sentAt ?? "";
      return new Date(rightTime).getTime() - new Date(leftTime).getTime();
    });
}

export function MessagingCenter({ role, emptyState }: MessagingCenterProps) {
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  // A failed load and a failed send are kept apart: a message that could not be sent never hides the conversation.
  const [loadFailed, setLoadFailed] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadFailed(null);

    fetch("/api/guardian/messages", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("Unable to load messages. Try again.");
        return (await res.json()) as MessageRecord[];
      })
      .then((data) => {
        if (!active) return;
        setMessages(Array.isArray(data) ? data : []);
      })
      .catch((err: Error) => {
        if (!active) return;
        setLoadFailed(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const threads = useMemo(() => buildThreads(messages), [messages]);
  const activeThread = threads.find((thread) => thread.id === activeThreadId) ?? threads[0] ?? null;

  useEffect(() => {
    if (!activeThread && threads[0]) {
      setActiveThreadId(threads[0].id);
    }
  }, [activeThread, threads]);

  useEffect(() => {
    if (!activeThread) return;

    const unreadMessages = activeThread.messages.filter(
      (message) => !message.read && message.fromRole !== role
    );

    if (unreadMessages.length === 0) return;

    setMessages((current) =>
      current.map((message) =>
        unreadMessages.some((candidate) => candidate.messageId === message.messageId)
          ? { ...message, read: true }
          : message
      )
    );

    unreadMessages.forEach((message) => {
      fetch(`/api/guardian/messages/${message.messageId}/read`, { method: "PATCH" }).catch(() => {
        return undefined;
      });
    });
  }, [activeThread, role]);

  async function handleSend() {
    if (!activeThread || !draft.trim()) return;

    const sentAt = new Date().toISOString();
    const optimisticId = `tmp-${sentAt}`;
    const optimisticMessage: MessageRecord = {
      messageId: optimisticId,
      guardianId: activeThread.guardianId,
      teacherId: activeThread.teacherId,
      studentId: activeThread.studentId,
      guardianName: activeThread.guardianName,
      teacherName: activeThread.teacherName,
      studentName: activeThread.studentName,
      subject: activeThread.subject,
      fromRole: role,
      fromName: role === "teacher" ? activeThread.teacherName : activeThread.guardianName,
      body: draft.trim(),
      sentAt,
      read: true,
    };

    const payload =
      role === "teacher"
        ? {
            guardianId: activeThread.guardianId,
            studentId: activeThread.studentId,
            body: draft.trim(),
          }
        : {
            teacherId: activeThread.teacherId,
            studentId: activeThread.studentId,
            body: draft.trim(),
          };

    setSending(true);
    setError(null);
    setDraft("");
    setMessages((current) => [...current, optimisticMessage]);

    try {
      const res = await fetch("/api/guardian/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error ?? "Unable to send message.");
      }

      setMessages((current) =>
        current.map((message) =>
          message.messageId === optimisticId ? { ...message, messageId: data.messageId } : message
        )
      );
    } catch (err: any) {
      setDraft(optimisticMessage.body);
      setMessages((current) =>
        current.filter((message) => message.messageId !== optimisticId)
      );
      setError(err?.message ?? "Unable to send message.");
    } finally {
      setSending(false);
    }
  }

  if (loading) return <section className="home-panel" role="status"><p>Loading messages…</p></section>;
  if (loadFailed) return <div className="home-unsent" data-problem role="alert"><p>{loadFailed}</p></div>;
  if (threads.length === 0) return <section className="home-panel"><p>{emptyState}</p></section>;

  const title = (thread: ThreadRecord) => (role === "teacher" ? thread.guardianName : thread.teacherName);
  const about = (thread: ThreadRecord) => (role === "teacher" ? `About ${thread.studentName}` : thread.subject ? subjectLabel(thread.subject) : thread.studentName);

  return (
    <div className="staff-two">
      <nav className="home-panel" aria-label="Conversations">
        <ul className="staff-people">{threads.map((thread) => {
          const last = thread.messages[thread.messages.length - 1];
          const unread = thread.messages.filter((message) => !message.read && message.fromRole !== role).length;
          return <li key={thread.id}><button type="button" aria-current={activeThread?.id === thread.id} onClick={() => { setActiveThreadId(thread.id); setError(null); }}>
            <b>{title(thread)}{unread > 0 && ` (${unread} new)`}</b><small>{about(thread)}</small><small className="staff-short">{last.body}</small><small>{formatTimestamp(last.sentAt)}</small>
          </button></li>;
        })}</ul>
      </nav>

      <section className="home-panel" aria-labelledby="talk-heading">
        <div><h2 id="talk-heading">{activeThread && title(activeThread)}</h2><small>{activeThread && about(activeThread)}</small></div>
        <div role="log" aria-live="polite" aria-label="Message feed" className="staff-talk" tabIndex={0}>
          {activeThread?.messages.map((message) => <div key={message.messageId} data-mine={message.fromRole === role || undefined}>
            <small>{message.fromRole === role ? "You" : message.fromName} · {formatTimestamp(message.sentAt)}</small><p>{message.body}</p>
          </div>)}
        </div>
        <form className="staff-form" onSubmit={(event) => { event.preventDefault(); void handleSend(); }}>
          <label className="staff-field">Your message<textarea rows={3} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Write a message..." /></label>
          {error && <div className="home-unsent" data-problem role="alert"><p>{error} Your words are still here.</p></div>}
          <div className="staff-buttons"><InteractiveButton primary type="submit" disabled={sending || !draft.trim()}>{sending ? "Sending..." : "Send"}</InteractiveButton></div>
        </form>
      </section>
    </div>
  );
}
