import { EventCalendar } from "@/components/EventCalendar";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

export default function StudentEventsPage() {
  return (
    <main className="home" aria-labelledby="events-heading">
      <header className="home-top"><h1 id="events-heading">School Calendar</h1></header>
      <EventCalendar role="STUDENT" compact={false} />
    </main>
  );
}
