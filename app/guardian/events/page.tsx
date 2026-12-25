import { EventCalendar } from "@/components/EventCalendar";

export default function GuardianEventsPage() {
  return <div className="home"><header className="parent-top"><h1>School events</h1></header><EventCalendar role="GUARDIAN" compact={false} /></div>;
}
