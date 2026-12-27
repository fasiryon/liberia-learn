import { Award, BarChart2, BookOpen, MessageCircle, WifiOff } from "lucide-react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

const STEPS = [
  { title: "Start today's lesson", words: "See your lessons for today and begin.", action: "See today", href: "/student/today", Icon: BookOpen },
  { title: "Save a lesson", words: "Saved lessons open even when there is no internet.", action: "See saved lessons", href: "/student/offline-lessons", Icon: WifiOff },
  { title: "Get help", words: "Ask when something in a lesson is not clear.", action: "Get help", href: "/student/help", Icon: MessageCircle },
  { title: "See your progress", words: "See how you are doing in each subject.", action: "See progress", href: "/student/progress", Icon: BarChart2 },
  { title: "Earn a certificate", words: "Finish lessons and pass exams to earn one.", action: "See certificates", href: "/student/certificates", Icon: Award },
];

export default function StudentOnboardingPage() {
  return (
    <main className="home pages-narrow" aria-labelledby="welcome-heading" data-testid="onboarding-checklist">
      <header className="home-top"><div><h1 id="welcome-heading">Welcome to LiberiaLearn</h1><p>Five things you can do here.</p></div><InteractiveButton primary href="/student/today">Start learning</InteractiveButton></header>
      <ol className="pages-list">{STEPS.map(({ title, words, action, href, Icon }, index) => (
        <li key={title} className="pages-row" data-testid={`onboarding-step-${index + 1}`}>
          <Icon aria-hidden="true" strokeWidth={1.5} className="welcome-icon" />
          <div><b>{title}</b><br /><small>{words}</small></div>
          <InteractiveButton href={href}>{action}</InteractiveButton>
        </li>
      ))}</ol>
    </main>
  );
}
