"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";

/** Accepts the whole link the school sent, or only the code at its end. */
const codeFrom = (pasted: string) => { const text = pasted.trim(); return /[?&]token=([^&#\s]+)/.exec(text)?.[1] ? decodeURIComponent(/[?&]token=([^&#\s]+)/.exec(text)![1]) : text; };
const REASONS: Record<string, string> = {
  "Token has already been used": "This link has been used already. Ask the school for a new one.",
  "Token has expired": "This link is too old. Ask the school for a new one.",
  "Invalid or expired token": "This link does not work. Check that you copied all of it, or ask the school for a new one.",
  Forbidden: "This link is from a different school than your account. Ask the school for help.",
};

export default function GuardianLinkPage() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { setText(new URLSearchParams(window.location.search).get("token") ?? ""); }, []);

  async function add(event: React.FormEvent) {
    event.preventDefault(); setState("busy"); setProblem(null);
    const token = codeFrom(text);
    try {
      const res = await fetch("/api/guardian/link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
      if (res.status === 401) { router.push(`/login?next=${encodeURIComponent(`/guardian/link?token=${encodeURIComponent(token)}`)}`); return; }
      if (res.ok) { setState("done"); router.refresh(); return; }
      setProblem(REASONS[(await res.json().catch(() => null))?.error] ?? "Your child was not added. Please try again.");
    } catch { setProblem("Your child was not added. Please try again."); }
    setState("idle");
  }
  return <div className="home"><header className="parent-top"><h1>Add a child</h1></header><section className="home-panel">
    {state === "done" ? <><p role="status">Your child is added.</p><InteractiveButton primary href="/guardian/dashboard">See their day</InteractiveButton></>
      : <form className="parent-write" onSubmit={add}><p>Ask the school for an invite link, then paste it here.</p>
        <label>Invite link<input required value={text} onChange={(event) => setText(event.target.value)} autoComplete="off" /></label>
        <div className="parent-picks"><InteractiveButton primary type="submit" disabled={state === "busy" || !text.trim()}>{state === "busy" ? "Adding…" : "Add my child"}</InteractiveButton></div><p role="alert">{problem}</p></form>}
  </section></div>;
}
