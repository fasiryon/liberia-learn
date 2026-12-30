import { LessonHomework } from "@/components/teacher/LessonHomework";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

/** One taught lesson's homework. The server decides who may read it or give it. */
export default function HomeworkForLessonPage({ params }: { params: { id: string } }) {
  return (
    <div className="home">
      <header className="home-top"><div><h1>Give homework</h1></div><InteractiveButton href="/teacher/schedule">Back to schedule</InteractiveButton></header>
      <section className="home-panel staff-narrow"><LessonHomework scheduledWorkId={params.id} /></section>
    </div>
  );
}
