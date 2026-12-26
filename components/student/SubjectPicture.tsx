/**
 * The approved subject drawings (24 December 2026). They show the subject, never a particular
 * lesson, so they are decoration: hidden from screen readers, and always beside the subject's name.
 */
export type PictureName = "math" | "english" | "science" | "social" | "general";
const KNOWN: ReadonlyArray<readonly [PictureName, RegExp]> = [
  // First, so that Computer Science does not get the plant.
  ["general", /comput|technolog|\bict\b/i],
  ["math", /math|algebra|geometry|statistic/i],
  ["social", /social|civic|histor|geograph|econom|government/i],
  ["english", /english|language|literature|reading|writing|phonics/i],
  ["science", /science|biology|chemistry|physics|agric|health/i],
];
export const pictureFor = (subject: string | null | undefined): PictureName => KNOWN.find(([, words]) => subject && words.test(subject))?.[0] ?? "general";

const BACK: Record<PictureName, string> = { math: "#e8b84b", english: "#e8919e", science: "#b9d6b5", social: "#a8a8b8", general: "#e6d3b8" };
function Drawing({ name }: { name: PictureName }) {
  if (name === "math") return <><g className="mv"><path d="M18 82 50 24l32 58z" fill="#1a1a18" /><path d="M36 72l14-26 14 26z" fill="#e8b84b" /></g><rect x="60" y="56" width="30" height="30" rx="4" fill="#f5f0e8" /><path d="M60 66h7M60 76h7" stroke="#1a1a18" strokeWidth="2" /></>;
  if (name === "english") return <><g className="mv"><path d="M52 36q-16-12-36-7v48q20-5 36 7z" fill="#fffdf9" /><path d="M52 36q16-12 36-7v48q-20-5-36 7z" fill="#f0e4d6" /><path d="M24 42q10-1 20 4M24 53q10-1 20 4M60 46q10-5 20-4M60 57q10-5 20-4" stroke="#1a1a18" strokeWidth="3" fill="none" /></g><path d="M52 36v48" stroke="#a34f5d" strokeWidth="3" /></>;
  if (name === "science") return <><path d="M34 66h38l-5 24H39z" fill="#c8956a" /><g className="mv"><path d="M53 66V34" stroke="#3f6b3c" strokeWidth="5" /><path d="M53 50q-26 2-28-20 25-2 28 20M53 42q2-24 28-22 0 22-28 22" fill="#4f8a49" /></g><rect x="31" y="62" width="44" height="9" rx="3" fill="#a87650" /></>;
  if (name === "social") return <><path d="M34 90h36M52 90V78" stroke="#1a1a18" strokeWidth="6" /><g className="mv"><circle cx="52" cy="48" r="30" fill="#f5f0e8" /><path d="M38 24q18-4 18 10t-14 10-18 2q2-15 14-22M58 46q18-4 22 6-6 20-18 24-8-14-4-30" fill="#c8956a" /></g></>;
  return <><rect x="22" y="66" width="60" height="16" rx="4" fill="#a34f5d" /><rect x="27" y="50" width="52" height="16" rx="4" fill="#3f6b3c" /><path d="M27 58h52M22 74h60" stroke="#f5f0e8" strokeWidth="3" /><g className="mv"><path d="M40 48l26-26 8 8-26 26-11 3z" fill="#e8b84b" /><path d="M40 48l8 8-11 3z" fill="#1a1a18" /></g></>;
}

export function SubjectPicture({ subject }: { subject: string | null | undefined }) {
  const name = pictureFor(subject);
  return <svg viewBox="0 0 104 104" aria-hidden="true" focusable="false"><rect width="104" height="104" fill={BACK[name]} /><Drawing name={name} /></svg>;
}

/** The large picture beside the next lesson: hills and sun with the subject's drawing in front. */
export function SubjectScene({ subject }: { subject: string | null | undefined }) {
  const name = pictureFor(subject);
  return <div className="home-art" data-picture={name}><svg viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
    <rect width="400" height="300" fill="#cfe3d2" /><circle cx="338" cy="52" r="24" fill="#e8b84b" />
    <path d="M0 110q90-46 190-14t210-24v228H0z" fill="#b4d3b4" /><path d="M0 214q120-30 230-6t170-10v102H0z" fill="#8fbb8d" />
    <circle cx="200" cy="158" r="104" fill="#fffdf9" /><circle cx="200" cy="158" r="94" fill={BACK[name]} />
    <g transform="translate(122 80) scale(1.5)"><Drawing name={name} /></g></svg></div>;
}

/** For a picture of another shape: the subject's drawing on a 104 by 104 square, and its background. */
export const pictureBack = (subject: string | null | undefined) => BACK[pictureFor(subject)];
export function SubjectDrawing({ subject }: { subject: string | null | undefined }) { return <Drawing name={pictureFor(subject)} />; }
