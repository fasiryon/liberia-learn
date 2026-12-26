import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "./StudentHome.css";
import "./StudentPages.css";

/** The approved Help page: four plain ways to get help, each leading to a page that already exists. */
export function StudentHelp({ tutor }: { tutor: boolean }) {
  return <main className="home" aria-labelledby="help-heading">
    <header className="home-top"><h1 id="help-heading">Help</h1></header>
    <div className="pages-cards">
      <section className="home-panel" aria-labelledby="help-teacher"><h2 id="help-teacher">Ask my teacher</h2><p>Send a message about a lesson or homework.</p>
        <InteractiveButton primary href="/student/messages">Write a message</InteractiveButton></section>
      <section className="home-panel" aria-labelledby="help-tutor"><h2 id="help-tutor">Ask the tutor</h2><p>{tutor ? "Get a hint about the lesson you are on. The tutor is a computer and can be wrong." : "The tutor is not available right now. Ask your teacher."}</p>
        {tutor && <InteractiveButton href="/student/ai-tutor">Ask a question</InteractiveButton>}</section>
      <section className="home-panel" aria-labelledby="help-offline"><h2 id="help-offline">Use it without internet</h2><p>Save lessons on this device, and see if your work was sent.</p>
        <div className="pages-links"><InteractiveButton href="/student/offline-lessons">Saved lessons</InteractiveButton><InteractiveButton href="/student/offline-status">Was my work sent?</InteractiveButton></div></section>
      <section className="home-panel" aria-labelledby="help-wrong"><h2 id="help-wrong">Something is wrong</h2><p>Tell an adult at school you trust. They can help you.</p></section>
    </div>
  </main>;
}
