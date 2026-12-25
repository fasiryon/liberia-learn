"use client";

import { useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";

export type NewSignIn = { userId: string; name: string; loginId: string | null; tempPin: string; phone: string | null };

/** The first PIN is shown once, here, for the administrator to hand over. */
export function SignInDetails({ person, onClose }: { person: NewSignIn; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  async function text() {
    setBusy(true); setSaid(null);
    try {
      const res = await fetch("/api/admin/credentials/send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: person.userId, pin: person.tempPin }) });
      const body = await res.json().catch(() => null);
      setSaid(res.ok ? `The text message was sent to ${body?.phone ?? "their phone"}.` : "The text message was not sent. Print the card instead.");
    } catch { setSaid("The text message was not sent. Print the card instead."); } finally { setBusy(false); }
  }
  const print = () => window.open(`/admin/credential-card?userId=${encodeURIComponent(person.userId)}&pin=${encodeURIComponent(person.tempPin)}`, "_blank", "noopener,noreferrer");
  return <section className="home-panel" aria-labelledby="sign-in-heading"><h2 id="sign-in-heading">How {person.name} signs in</h2>
    <p>School ID <span className="people-pin">{person.loginId ?? "Not known"}</span></p><p>First PIN <span className="people-pin">{person.tempPin}</span></p>
    <p>Write this down or print it now. The PIN is not shown again.</p>
    <div className="people-actions"><InteractiveButton primary onClick={print}>Print the card</InteractiveButton>{person.phone && <InteractiveButton disabled={busy} onClick={() => void text()}>{busy ? "Sending…" : "Send by text message"}</InteractiveButton>}<InteractiveButton onClick={onClose}>Done</InteractiveButton></div>
    {!person.phone && <p>There is no phone number, so it cannot be sent by text message.</p>}<p role="status">{said}</p></section>;
}
