/**
 * U5 (Milestone A, D-7): shown when the server refuses a rotating lesson because it is not one of today's blocks at
 * this time. The server decides (NOT_SCHEDULED_NOW); this only explains and offers the ways back. No lesson content.
 */
export function NotScheduledNow() {
  return (
    <main className="ll7-day ll3-scope" data-preview-refusal="NOT_SCHEDULED_NOW">
      <h1 className="ll7-day-title">This lesson is not scheduled right now</h1>
      <p className="ll7-day-note">
        Today&apos;s timetable has a different lesson at this time. You can open this lesson outside your lesson times for practice or revision.
      </p>
      <ul className="ll7-day-note">
        <li><a href="/learn/day">Go to my school day</a></li>
        <li><a href="/student/homework">My homework</a></li>
      </ul>
    </main>
  );
}
