import { AdminClasses } from "@/components/staff/AdminClasses";
import { NoSchool } from "@/components/staff/NoSchool";
import { adminVisitor } from "@/lib/admin/adminSchool";
import { schoolClasses } from "@/lib/admin/schoolDay";

export const dynamic = "force-dynamic";

export default async function AdminClassesPage() {
  const visitor = await adminVisitor();
  if (!visitor.schoolId) return <NoSchool visitor={visitor} />;
  const now = new Date();
  const work = await schoolClasses(visitor.schoolId, now).catch(() => null);
  return <AdminClasses classes={work?.classes ?? null} schoolDay={now.getUTCDay() % 6 !== 0} />;
}
