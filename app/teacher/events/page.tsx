import { EventCalendar } from "@/components/EventCalendar";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

export default function TeacherEventsPage() {
  return (
    <div className="home">
      <header className="home-top"><h1>School calendar</h1></header>
      <section className="home-panel" aria-label="Events"><div className="w-full"><EventCalendar role="TEACHER" compact={false} /></div></section>
    </div>
  );
}
