import { AttachDemoSchoolButton } from "@/app/admin/AttachDemoSchoolButton";
import type { AdminVisitor } from "@/lib/admin/adminSchool";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";

/** An administrator account that no school has been given to. Only LiberiaLearn's own staff see the demo button. */
export function NoSchool({ visitor }: { visitor: AdminVisitor }) {
  return <div className="home"><header className="home-top"><h1>No School Assigned</h1></header>
    <section className="home-panel"><p>Your administrator account{visitor.email ? ` (${visitor.email})` : ""} does not have a school yet.</p>
      {visitor.isPlatformAdmin ? <><p>Attach to the demo school to look around, or sign out and use the demo administrator account.</p><AttachDemoSchoolButton /></>
        : <><p>Ask LiberiaLearn support to add your school to this account.</p><InteractiveButton href="/help">Help and guides</InteractiveButton></>}
    </section></div>;
}
