"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams } from "next/navigation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

type Thread = {
  id: string;
  title: string;
  authorId: string;
  authorRole: string;
  pinned: boolean;
  locked: boolean;
  createdAt: string;
  updatedAt: string;
  author: { id: string; name: string | null };
  _count: { posts: number };
};

type Post = {
  id: string;
  body: string;
  authorId: string;
  authorRole: string;
  upvotes: number;
  flagged: boolean;
  pending: boolean;
  createdAt: string;
  author: { id: string; name: string | null };
  replies: Post[];
  upvoters: { id: string }[];
};

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

const ROLE: Record<string, string> = { TEACHER: "Teacher", ADMIN: "School office" };

function PostWords({ post }: { post: Post }) {
  return (
    <>
      <p><b>{post.author.name ?? "Unknown"}</b>{ROLE[post.authorRole] && <b className="disc-role"> {ROLE[post.authorRole]}</b>} <small>{timeAgo(post.createdAt)}</small></p>
      <p className="disc-words">{post.body}</p>
      {post.pending && <small>Your classmates will see this after your teacher allows it.</small>}
    </>
  );
}

/** `fetch` that gives null when there is no connection, so every caller can say so in one place. */
const ask = (url: string, init?: RequestInit): Promise<Response | null> => fetch(url, init).catch(() => null);

export default function StudentClassDiscussionPage() {
  const params = useParams();
  const classId = params.classId as string;
  const [threads, setThreads] = useState<Thread[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedThreadId, setExpandedThreadId] = useState<string | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [postsLoading, setPostsLoading] = useState(false);
  const [showNewThread, setShowNewThread] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newBody, setNewBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [replyBody, setReplyBody] = useState("");
  const [error, setError] = useState<string | null>(null);

  const loadThreads = useCallback(async () => {
    setLoading(true);
    try {
      const res = await ask(`/api/discussion/threads?classId=${classId}`);
      if (res?.ok) setThreads(await res.json());
      else setError("The questions did not load. Check your connection and open this page again.");
    } finally {
      setLoading(false);
    }
  }, [classId]);

  useEffect(() => {
    loadThreads();
  }, [loadThreads]);

  const openThread = async (threadId: string) => {
    if (expandedThreadId === threadId) {
      setExpandedThreadId(null);
      return;
    }
    setExpandedThreadId(threadId);
    setPosts([]);
    setError(null);
    setPostsLoading(true);
    try {
      const res = await ask(`/api/discussion/threads/${threadId}/posts`);
      if (res?.ok) setPosts(await res.json());
      else setError("The replies did not load. Check your connection and open the question again.");
    } finally {
      setPostsLoading(false);
    }
  };

  const handleNewThread = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newBody.trim()) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await ask("/api/discussion/threads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ classId, title: newTitle, body: newBody }),
      });
      if (res?.ok) {
        setNewTitle("");
        setNewBody("");
        setShowNewThread(false);
        await loadThreads();
      } else setError("Your question was not sent. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReply = async (threadId: string, parentPostId?: string) => {
    if (!replyBody.trim()) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await ask("/api/discussion/posts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ threadId, body: replyBody, parentPostId }),
      });
      if (res?.ok) {
        setReplyBody("");
        setReplyingTo(null);
        const postsRes = await ask(`/api/discussion/threads/${threadId}/posts`);
        if (postsRes?.ok) setPosts(await postsRes.json());
        else setError("Your reply was sent, but the replies did not load. Open the question again to see it.");
      } else setError("Your reply was not sent. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpvote = async (postId: string) => {
    await ask(`/api/discussion/posts/${postId}/upvote`, { method: "PATCH" });
    if (expandedThreadId) {
      const res = await ask(`/api/discussion/threads/${expandedThreadId}/posts`);
      if (res?.ok) setPosts(await res.json());
    }
  };

  return (
    <main className="home pages-narrow" aria-labelledby="class-discussion-heading">
      <header className="home-top">
        <h1 id="class-discussion-heading">Class discussion</h1>
        <div className="pages-links">
          <InteractiveButton href="/student/discussion">All classes</InteractiveButton>
          <InteractiveButton primary aria-expanded={showNewThread} onClick={() => setShowNewThread(!showNewThread)}>Ask a question</InteractiveButton>
        </div>
      </header>
      <div className="pages-stack">
        {error && <p className="home-panel home-late" role="alert">{error}</p>}
        {showNewThread && (
          <form onSubmit={handleNewThread} className="home-panel msg-form" aria-labelledby="new-question">
            <h2 id="new-question">Your question</h2>
            <label>Title<input type="text" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} required /></label>
            <label>What do you want to ask?<textarea value={newBody} onChange={(e) => setNewBody(e.target.value)} rows={4} required /></label>
            <div className="pages-links">
              <InteractiveButton primary type="submit" disabled={submitting}>{submitting ? "Sending…" : "Send question"}</InteractiveButton>
              <InteractiveButton onClick={() => setShowNewThread(false)}>Cancel</InteractiveButton>
            </div>
          </form>
        )}
        {loading ? <p className="home-panel" role="status">Loading questions…</p>
          : threads.length === 0 ? !error && <p className="home-panel">No one has asked a question yet. You can ask the first one.</p>
          : <ul className="pages-stack">{threads.map((thread) => {
            const open = expandedThreadId === thread.id;
            return (
              <li key={thread.id} className="home-panel">
                <div className="pages-top">
                  <div>
                    <h2>{thread.title}</h2>
                    <small>{thread.author.name ?? "Unknown"}, {timeAgo(thread.createdAt)}. {thread._count.posts} {thread._count.posts === 1 ? "reply" : "replies"}.{thread.pinned ? " Kept at the top." : ""}{thread.locked ? " Closed to new replies." : ""}</small>
                  </div>
                  <InteractiveButton aria-expanded={open} aria-label={`${open ? "Close" : "Read"}: ${thread.title}`} onClick={() => openThread(thread.id)}>{open ? "Close" : "Read"}</InteractiveButton>
                </div>
                {open && (postsLoading ? <p role="status">Loading replies…</p> : <>
                  {posts.length === 0 && !error && <p>No replies yet.</p>}
                  <ul className="pages-stack disc-posts">{posts.map((post) => (
                    <li key={post.id} className="pages-note">
                      <PostWords post={post} />
                      <div className="pages-links">
                        <InteractiveButton aria-label={`This helped. ${post.upvotes} so far`} onClick={() => handleUpvote(post.id)}>This helped ({post.upvotes})</InteractiveButton>
                        {!thread.locked && <InteractiveButton aria-expanded={replyingTo === post.id} onClick={() => setReplyingTo(replyingTo === post.id ? null : post.id)}>Reply</InteractiveButton>}
                      </div>
                      {replyingTo === post.id && (
                        <div className="msg-form pages-stack">
                          <label>Reply to {post.author.name ?? "this post"}<textarea value={replyBody} onChange={(e) => setReplyBody(e.target.value)} rows={2} /></label>
                          <div><InteractiveButton primary onClick={() => handleReply(thread.id, post.id)} disabled={submitting || !replyBody.trim()}>Send reply</InteractiveButton></div>
                        </div>
                      )}
                      {post.replies.length > 0 && <ul className="disc-replies">{post.replies.map((reply) => <li key={reply.id}><PostWords post={reply} /></li>)}</ul>}
                    </li>
                  ))}</ul>
                  {thread.locked ? <p>Your teacher has closed this question to new replies.</p> : !replyingTo && (
                    <div className="msg-form pages-stack disc-posts">
                      <label>Reply to this question<textarea value={replyBody} onChange={(e) => setReplyBody(e.target.value)} rows={2} /></label>
                      <div><InteractiveButton primary onClick={() => handleReply(thread.id)} disabled={submitting || !replyBody.trim()}>Send reply</InteractiveButton></div>
                    </div>
                  )}
                </>)}
              </li>
            );
          })}</ul>}
      </div>
    </main>
  );
}
