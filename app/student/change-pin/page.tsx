"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

export default function StudentChangePinPage() {
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const response = await fetch("/api/student/change-pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin, confirmPin }),
      });

      const data = await response.json().catch(() => null);
      if (!response.ok) {
        setError(data?.error ?? "Unable to update PIN.");
        return;
      }

      // The PIN change revoked every earlier session (server-side), so sign in again with the new PIN.
      if (data?.reauthenticate) { await signOut({ callbackUrl: "/login?credentialChanged=1" }); return; }
      router.push(data?.nextPath === "/student/placement" ? "/student/placement" : "/dashboard");
      router.refresh();
    } catch {
      setError("Unable to update PIN right now. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  const box = (label: string, value: string, set: (value: string) => void) => (
    <label>{label}<input type="password" inputMode="numeric" pattern="[0-9]{4,6}" minLength={4} maxLength={6} required autoComplete="new-password"
      value={value} onChange={(event) => set(event.target.value.replace(/\D/g, "").slice(0, 6))} /></label>
  );
  return (
    <main className="home pages-narrow" aria-labelledby="pin-heading">
      <header className="home-top"><h1 id="pin-heading">Set a new PIN</h1></header>
      <form className="home-panel msg-form" onSubmit={handleSubmit}>
        <p>Choose 4 to 6 numbers that only you know.</p>
        {box("New PIN", pin, setPin)}
        {box("Type the new PIN again", confirmPin, setConfirmPin)}
        {error && <p className="home-late" role="alert">{error}</p>}
        <InteractiveButton primary type="submit" disabled={loading || pin.length < 4 || confirmPin.length < 4}>{loading ? "Saving your PIN…" : "Save my PIN"}</InteractiveButton>
      </form>
    </main>
  );
}
