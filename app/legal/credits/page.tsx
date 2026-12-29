import { LegalPageShell } from "@/app/legal/LegalPageShell";
import { CREDITS } from "@/lib/legal/credits";

export const metadata = { title: "Credits & Licensing - LiberiaLearn" };

const LINK = "text-[var(--ll-text)] underline underline-offset-2 hover:decoration-2";

export default function CreditsPage() {
  return (
    <LegalPageShell title="Credits & Licensing">
      <section>
        <p>
          LiberiaLearn uses some material made by others. Thank you to the people who share it. Each item stays under its
          own license, and its makers offer it as it is, without a warranty. They have not reviewed or endorsed LiberiaLearn.
        </p>
        <p className="mt-2">Photos from photo libraries and quoted sources are credited in the lesson that shows them.</p>
      </section>
      {CREDITS.map((credit) => (
        <section key={credit.id} id={credit.id} aria-labelledby={`${credit.id}-title`}>
          <h2 id={`${credit.id}-title`} className="text-xl font-semibold text-[var(--ll-text)]">{credit.title}</h2>
          <dl className="mt-2 grid gap-x-6 gap-y-2 sm:grid-cols-[9rem_minmax(0,1fr)]">
            <dt className="font-semibold">Where we use it</dt><dd>{credit.where}</dd>
            <dt className="font-semibold">Made by</dt><dd>{credit.makers}</dd>
            <dt className="font-semibold">Source</dt>
            <dd><ul>{[...credit.sources, ...(credit.more ?? [])].map((source) => <li key={source.href}><a className={LINK} href={source.href}>{source.label}</a></li>)}</ul></dd>
            <dt className="font-semibold">Changes</dt><dd>{credit.changes}</dd>
            <dt className="font-semibold">License</dt><dd><a className={LINK} href={credit.licence.href} rel="license">{credit.licence.name}</a></dd>
          </dl>
        </section>
      ))}
    </LegalPageShell>
  );
}
