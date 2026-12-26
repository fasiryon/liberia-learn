"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { BrandMark } from "@/components/ui/BrandMark";
import { PublicFooter } from "@/components/PublicFooter";
import { ModeSwitch } from "@/components/frame/ModeSwitch";
import type { StudentMode } from "@/lib/student/schoolTheme";
import "./FrontPage.css";

const FILM = "https://www.youtube-nocookie.com/embed/OA4pzAnqpuc?autoplay=1&rel=0";

/** A garden the visitor can resize: the page teaches one idea the way a lab does. */
function Garden() {
  const [length, setLength] = useState(8);
  const [width, setWidth] = useState(5);
  const cell = 30, w = length * cell, h = width * cell, x = (440 - w) / 2, y = (290 - h) / 2 + 18;
  return <div className="fp-try">
    <svg viewBox="0 0 440 300" role="img" aria-label={`A garden ${length} metres long and ${width} metres wide with a fence around it`}>
      <path d="M-420 60q210 50 420 10q100-40 210-12t230-20q210-30 420 20v700H-420z" fill="#b4d3b4" />
      <circle cx="398" cy="40" r="22" fill="#E8B84B" />
      <rect x={x} y={y} width={w} height={h} fill="#9a6a45" />
      {Array.from({ length: length * width }, (_, i) => {
        const cx = x + (i % length) * cell + 15, cy = y + Math.floor(i / length) * cell;
        return <g key={i}><path d={`M${cx} ${cy + 25}v-12`} stroke="#3f6b3c" strokeWidth="3" /><path d={`M${cx} ${cy + 15}q-11-2-10-9 9 0 10 9q1-10 10-9 1 7-10 9`} fill="#5e9a55" /></g>;
      })}
      <rect x={x} y={y} width={w} height={h} fill="none" stroke="#f5f0e8" strokeWidth="9" />
      <rect x={x} y={y} width={w} height={h} fill="none" stroke="#1a1a18" strokeWidth="4" strokeDasharray="5 5" />
      <g fontSize="17" fontWeight="700" textAnchor="middle" fill="#1a1a18"><text x="220" y={y - 13}>{length} m</text><text x={x - 28} y={y + h / 2 + 6}>{width} m</text></g>
    </svg>
    <div className="fp-controls">
      <label>Length: {length} m<input type="range" min={3} max={10} value={length} onChange={(event) => setLength(Number(event.target.value))} /></label>
      <label>Width: {width} m<input type="range" min={2} max={6} value={width} onChange={(event) => setWidth(Number(event.target.value))} /></label>
      <p aria-live="polite">Boima needs <b>{2 * (length + width)} m</b> of fence.</p>
    </div>
  </div>;
}

function Person({ back, skin, top, children }: { back: string; skin: string; top: string; children: ReactNode }) {
  return <svg viewBox="0 0 240 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect width="240" height="160" fill={back} /><path d="M66 160q4-54 54-54t54 54z" fill={top} />
    <rect x="108" y="86" width="24" height="26" rx="10" fill={skin} /><circle cx="120" cy="68" r="32" fill={skin} />
    {children}
    <circle cx="109" cy="70" r="3" fill="#1a1a18" /><circle cx="131" cy="70" r="3" fill="#1a1a18" /><path d="M110 82q10 8 20 0" fill="none" stroke="#1a1a18" strokeWidth="3" strokeLinecap="round" />
  </svg>;
}

const PEOPLE: { name: string; role: "student" | "teacher" | "guardian" | "admin"; text: string; picture: ReactNode }[] = [
  { name: "Student", role: "student", text: "Today's classes, lessons, homework and labs.", picture: <Person back="#E8B84B" skin="#7a4a2b" top="#f5f0e8"><path d="M87 66q-2-36 33-36t33 36q-14-16-33-16t-33 16" fill="#1a1a18" /><path d="M108 108l12 14 12-14" fill="none" stroke="#a34f5d" strokeWidth="7" /></Person> },
  { name: "Teacher", role: "teacher", text: "Plan the week, see who needs help, and mark work.", picture: <Person back="#b9d6b5" skin="#5f3820" top="#a34f5d"><path d="M86 64q0-38 34-38t34 38q-6-18-34-18t-34 18" fill="#1a1a18" /><g fill="none" stroke="#1a1a18" strokeWidth="3"><circle cx="109" cy="70" r="9" /><circle cx="131" cy="70" r="9" /></g></Person> },
  { name: "Parent or guardian", role: "guardian", text: "Follow your own child's work and write to the teacher.", picture: <Person back="#E8919E" skin="#6b4025" top="#3f6b3c"><path d="M84 60q4-42 36-40t36 40q-36-22-72 0" fill="#6fa3b8" /><path d="M150 34q22-16 20 8-10 6-22 2" fill="#6fa3b8" /></Person> },
  { name: "School leader", role: "admin", text: "Classes, staff, families and reports in one place.", picture: <Person back="#A8A8B8" skin="#5a3520" top="#1a1a18"><path d="M88 60q2-30 32-30t32 30q-10-12-32-12t-32 12" fill="#3a3a36" /><path d="M106 106l14 22 14-22" fill="#f5f0e8" /><path d="M117 114h6l3 24-6 8-6-8z" fill="#E8B84B" /></Person> },
];

export function FrontPage({ initialMode = "light" }: { initialMode?: StudentMode }) {
  const [mode, setMode] = useState<StudentMode>(initialMode);
  const [playing, setPlaying] = useState(false);
  return <div className="fp" data-mode={mode}>
    <header className="fp-wrap fp-header">
      <Link href="/" className="fp-logo"><BrandMark size={30} /><span>LiberiaLearn</span></Link>
      <ModeSwitch mode={mode} onChange={setMode} />
      <Link href="/moe/login" className="fp-button">Ministry Officials</Link>
      <Link href="/login" className="fp-button fp-main">Sign in</Link>
    </header>
    <main id="main-content" className="fp-wrap">
      <div className="fp-hero">
        <div className="fp-words">
          <h1>Liberia learns by doing.</h1>
          <p>Students move, test and try ideas in hands-on labs. Teachers lead every class, and families see how it is going.</p>
          <div className="fp-row"><Link href="/login" className="fp-button fp-main">Sign in</Link><Link href="/enroll" className="fp-button">Bring it to my school</Link></div>
        </div>
        <Garden />
      </div>

      <section aria-labelledby="fp-who"><h2 id="fp-who">Who are you?</h2>
        <ul className="fp-people">{PEOPLE.map((person) => <li key={person.role}><Link href={`/login?role=${person.role}`}>{person.picture}<h3>{person.name}</h3><p>{person.text}</p><b>Sign in</b></Link></li>)}</ul>
        {/* The top bar has no room for this link on a phone. */}
        <Link href="/moe/login" className="fp-ministry">Ministry of Education officials sign in here</Link>
      </section>

      <section className="fp-last" data-playing={playing || undefined}>
        {/* The film is 960 x 720. The box keeps that 4:3 shape, so it is never cropped and has no bars. It loads only on request. */}
        <div className="fp-film">{playing
          ? <iframe src={FILM} title="How a school uses LiberiaLearn" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowFullScreen ref={(frame) => frame?.focus()} />
          : <button type="button" onClick={() => setPlaying(true)}>
            <svg viewBox="0 0 640 480" aria-hidden="true"><rect width="640" height="480" fill="#6fa3b8" /><path d="M0 330q160-70 330-20t310-40v210H0z" fill="#4f8a49" /><path d="M170 370V230l150-74 150 74v140z" fill="#f5f0e8" /><path d="M144 244 320 154l176 90" fill="none" stroke="#a34f5d" strokeWidth="18" /><path d="M200 262h50v40h-50zM390 262h50v40h-50z" fill="#6fa3b8" /><circle cx="320" cy="262" r="58" fill="#1a1a18" /><path d="M302 232l50 30-50 30z" fill="#E8B84B" /></svg>
            <b>Watch how a school uses it</b>
          </button>}</div>
        <div className="fp-join"><h2>Bring it to your school</h2><p>Tell us about your school and we will show you around.</p>
          <div className="fp-row"><Link href="/enroll" className="fp-button fp-main">Enroll my school</Link><Link href="/contact" className="fp-button">Ask for a briefing</Link></div></div>
      </section>
    </main>
    <PublicFooter />
  </div>;
}
