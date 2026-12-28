"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

const STEPS = [
  { title: "See your pupils", words: "The pupils in each of your classes.", action: "Open my classes", href: "/teacher/students" },
  { title: "Plan your first lesson", words: "Choose a lesson, a class and a day.", action: "Open the schedule", href: "/teacher/schedule" },
  { title: "Give an assignment", words: "Set work with a day to hand it in.", action: "Open assignments", href: "/teacher/assignments" },
  { title: "See how your classes are doing", words: "Who is on track and who needs help.", action: "Open home", href: "/teacher/dashboard" },
] as const;

export default function TeacherOnboardingPage() {
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);

  async function finish() {
    setLeaving(true);
    await fetch("/api/teacher/onboarding/complete", { method: "POST" }).catch(() => null);
    router.push("/teacher/dashboard");
  }

  return (
    <div className="home">
      <header className="home-top"><div><h1>Welcome to LiberiaLearn</h1><p>Four things to do first.</p></div></header>
      <section className="home-panel staff-narrow" aria-label="First steps">
        <ol className="staff-list">{STEPS.map((step, index) => <li key={step.href} className="home-row staff-row">
          <span><b>{index + 1}. {step.title}</b><small>{step.words}</small></span>
          <InteractiveButton href={step.href}>{step.action}</InteractiveButton>
        </li>)}</ol>
        <InteractiveButton primary onClick={() => void finish()} disabled={leaving}>{leaving ? "Opening…" : "I am ready"}</InteractiveButton>
      </section>
    </div>
  );
}
