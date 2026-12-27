"use client";

import { useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

export default function StudentPlacementIntroPage() {
  const [acknowledged, setAcknowledged] = useState(false);

  return (
    <main className="home pages-narrow" aria-labelledby="placement-heading">
      <header className="home-top"><h1 id="placement-heading">Grade Placement Assessment</h1></header>
      <div className="pages-stack">
        <section className="home-panel"><p>This assessment helps us place you in the right grade level for your subjects. It takes about 20 to 30 minutes.</p>
          <p>A teacher checks your results before your placement is confirmed.</p></section>
        <section className="home-panel" aria-labelledby="placement-expect"><h2 id="placement-expect">What to expect</h2>
          <ul className="home-list"><li className="pages-note">Answer each question as best you can.</li><li className="pages-note">There is no time limit. Take your time.</li><li className="pages-note">You can ask your teacher if you need help.</li></ul></section>
        <section className="home-panel">
          <label className="pages-check"><input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
            <span>I understand this assessment will be used to determine my grade placement</span></label>
          <div className="pages-links">{acknowledged ? <InteractiveButton primary href="/placement">Begin Assessment</InteractiveButton> : <InteractiveButton primary disabled>Begin Assessment</InteractiveButton>}
            <InteractiveButton href="/student/today">Back to today</InteractiveButton></div>
        </section>
      </div>
    </main>
  );
}
