import Link from "next/link";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";
import { LabExperienceCard } from "@/components/learner-experience/LabExperienceCard";
import type { LabExperience } from "@/lib/learner-experience/labExperience";
import { LABS_TAB_SECTIONS, type LabsTabModel } from "@/lib/learner-experience/labsTab";

type LabsSectionId = (typeof LABS_TAB_SECTIONS)[number]["id"];

const EMPTY: Record<LabsSectionId, string> = {
  "for-you": "Labs linked to the lessons you are learning will appear here.",
  assigned: "No labs have been assigned yet.",
  continue: "You have no unfinished labs.",
  library: "No released labs are available for your classes yet.",
  completed: "Labs you finish will appear here.",
};

/** The section shown when the URL names none: For You, then Continue, then Library. */
export function activeLabsSection(tab: LabsTabModel, requested: string | null) {
  const fallback = tab.forYou.length ? "for-you" : tab.continue.length ? "continue" : "library";
  return LABS_TAB_SECTIONS.find((section) => section.id === requested) ?? LABS_TAB_SECTIONS.find((section) => section.id === fallback)!;
}

/**
 * Labs hub presentation. `showcase` holds only labs the server granted to this
 * learner; the view never decides access itself.
 */
export function LabsHubView({ tab, requested, showcase, aiLabsEnabled }: { tab: LabsTabModel; requested: string | null; showcase: readonly LabExperience[]; aiLabsEnabled: boolean }) {
  const active = activeLabsSection(tab, requested);
  const entries = tab[active.key];
  // Five tabs that all count zero say nothing, and beside the interactive labs they would say that there are no labs.
  const any = LABS_TAB_SECTIONS.some((section) => tab[section.key].length > 0);
  return (
    <main className="home" aria-labelledby="labs-heading">
      <header className="home-top"><div><h1 id="labs-heading">Labs</h1><p>Change something and see what happens.</p></div>
        {!aiLabsEnabled && <p>The lab helper is switched off.</p>}</header>

      {showcase.length > 0 && <section aria-labelledby="showcase-labs-title">
        <h2 id="showcase-labs-title">Interactive labs</h2>
        <p><small>Open a lab to explore it. These are not linked to your lessons yet.</small></p>
        <div className="pages-cards mt-4">{showcase.map((lab) => <LabExperienceCard key={`showcase:${lab.labId}`} lab={lab} session={null} reason={null} badge="Showcase Lab" />)}</div>
      </section>}

      {any && <nav aria-label="Lab sections"><ul className="lab-tabs">{LABS_TAB_SECTIONS.map((section) => <li key={section.id}>
        <Link className="pdv2-action" href={`/student/labs?tab=${section.id}`} aria-current={section.id === active.id ? "page" : undefined}>{section.label}<span>{tab[section.key].length}</span></Link>
      </li>)}</ul></nav>}

      {(any || showcase.length === 0) && <section aria-labelledby="labs-section-title">
        <h2 id="labs-section-title" className="sr-only">{active.label}</h2>
        {entries.length === 0 ? <div className="home-panel"><p>{any ? EMPTY[active.id] : EMPTY.library}</p></div>
          : <div className="pages-cards">{entries.map((entry) => <LabExperienceCard key={`${entry.lab.labId}:${entry.session?.sessionId ?? "library"}`} lab={entry.lab} session={entry.session} reason={entry.reason} />)}</div>}
      </section>}
    </main>
  );
}
