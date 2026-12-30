import type { ReactNode } from "react";
import { SubjectDrawing, pictureBack } from "./SubjectPicture";

/**
 * One drawing for each lab we know, from the approved design (24 December 2026). They are decoration:
 * hidden from screen readers and always beside the lab's name. Any other lab gets its subject's drawing.
 */
const DRAWN: Record<string, { back: string; art: ReactNode }> = {
  "mount-coffee-hydropower": { back: "#cfe3d2", art: <><path d="M0 60h120l30 80H0z" fill="#6fa3b8" /><path d="M120 40h26l26 110h-52z" fill="#a8a8b8" /><path d="M150 132q60-6 150 0v38H140z" fill="#8fbccb" /><g className="lab-turn"><circle cx="215" cy="112" r="28" fill="#1a1a18" /><path d="M215 88v48M191 112h48" stroke="#e8b84b" strokeWidth="7" /></g></> },
  "fixture-simple-circuit": { back: "#e8b84b", art: <><path d="M60 45h180v85H60z" fill="none" stroke="#1a1a18" strokeWidth="6" /><circle cx="150" cy="45" r="24" fill="#fffdf9" stroke="#1a1a18" strokeWidth="5" /><path d="M141 45l9-9 9 9" stroke="#1a1a18" strokeWidth="4" fill="none" /><path d="M130 112v36M142 120v20M154 112v36M166 120v20" stroke="#1a1a18" strokeWidth="5" /></> },
  "g9-lifting-lever": { back: "#cfe3d2", art: <><path d="M0 134h300v36H0z" fill="#c8956a" /><path d="M118 74l-20 62M118 74l20 62" stroke="#1a1a18" strokeWidth="9" strokeLinecap="round" /><path d="M52 52l-22 38M52 52l22 38" stroke="#1a1a18" strokeWidth="4" /><path d="M26 88h52v32H26z" fill="#a8a8b8" /><ellipse cx="52" cy="88" rx="26" ry="7" fill="#f5f0e8" /><path d="M46 50l208 48" stroke="#e8b84b" strokeWidth="13" strokeLinecap="round" /><path d="M250 34v36M238 60l12 16 12-16" fill="none" stroke="#1a1a18" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" /></> },
  "fixture-lever": { back: "#c8956a", art: <><path d="M150 90l26 50h-52z" fill="#1a1a18" /><g className="lab-tip"><path d="M40 90h220" stroke="#f5f0e8" strokeWidth="10" /><rect x="42" y="48" width="42" height="38" rx="5" fill="#e8919e" /><rect x="226" y="62" width="26" height="24" rx="4" fill="#e8b84b" /></g></> },
  "g4-solid-figures": { back: "#a8a8b8", art: <><path d="M48 66l34-18 34 18-34 18z" fill="#f5f0e8" /><path d="M48 66v44l34 18V84z" fill="#e8b84b" /><path d="M116 66v44l-34 18V84z" fill="#c8956a" /><path d="M144 58v60a26 9 0 0 0 52 0V58z" fill="#6fa3b8" /><ellipse cx="170" cy="58" rx="26" ry="9" fill="#cfe3d2" /><path d="M238 38l28 80a28 9 0 0 1-56 0z" fill="#e8919e" /></> },
};

export function LabPicture({ labId, subject }: { labId: string; subject: string }) {
  const own = Object.hasOwn(DRAWN, labId) ? DRAWN[labId] : null;
  return <svg className="lab-picture" viewBox="0 0 300 170" aria-hidden="true" focusable="false" data-picture={own ? labId : "subject"}>
    <rect width="300" height="170" fill={own?.back ?? pictureBack(subject)} />
    {own?.art ?? <g transform="translate(80 15) scale(1.35)"><SubjectDrawing subject={subject} /></g>}
  </svg>;
}
