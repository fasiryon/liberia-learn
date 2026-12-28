"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

export default function TeacherChangePasswordPage() {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/teacher/change-password", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error ?? "Failed to change password.");
      }
      // The password change revoked every earlier session (server-side), so sign in again with the new password.
      if (data?.reauthenticate) { await signOut({ callbackUrl: "/login?credentialChanged=1" }); return; }
      router.push("/teacher/dashboard");
    } catch (err: any) {
      setError(err?.message ?? "Failed to change password.");
    } finally {
      setSubmitting(false);
    }
  }

  const box = (label: string, value: string, set: (value: string) => void, fresh: boolean) => (
    <label className="staff-field w-full">{label}<input type="password" value={value} onChange={(e) => set(e.target.value)} required minLength={fresh ? 8 : undefined} autoComplete={fresh ? "new-password" : "current-password"} /></label>
  );

  return (
    <div className="home">
      <header className="home-top"><h1>Change your password</h1></header>
      <form onSubmit={handleSubmit} className="home-panel staff-narrow staff-form">
        <p>If the school gave you a temporary password, type it first. Then choose your own, with 8 letters or numbers or more.</p>
        {box("The password you use now", currentPassword, setCurrentPassword, false)}
        {box("New password", newPassword, setNewPassword, true)}
        {box("Type the new password again", confirmPassword, setConfirmPassword, true)}
        {error && <p className="home-late" role="alert">{error}</p>}
        <InteractiveButton primary type="submit" disabled={submitting}>{submitting ? "Saving…" : "Save my new password"}</InteractiveButton>
      </form>
    </div>
  );
}
