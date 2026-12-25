import { InteractiveButton } from "@/components/ui/InteractiveButton";

export function NoChild({ failed }: { failed: boolean }) {
  return <div className="home"><header className="parent-top"><h1>{failed ? "Your children could not load" : "No child is linked yet"}</h1></header>
    <section className="home-panel">{failed ? <><p>Nothing is lost. Please open this page again.</p><InteractiveButton primary href="/guardian/dashboard">Try again</InteractiveButton></>
      : <><p>Ask your child&apos;s school for an invite link. It joins your account to your child.</p><InteractiveButton primary href="/guardian/link">Add a child</InteractiveButton></>}</section></div>;
}
