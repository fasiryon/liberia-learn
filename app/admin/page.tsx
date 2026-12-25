import { AdminHome } from "@/components/staff/AdminHome";
import { NoSchool } from "@/components/staff/NoSchool";
import { adminVisitor } from "@/lib/admin/adminSchool";
import { schoolHome } from "@/lib/admin/schoolDay";

export const dynamic = "force-dynamic";

export default async function AdminHomePage() {
  const visitor = await adminVisitor();
  if (!visitor.schoolId) return <NoSchool visitor={visitor} />;
  const now = new Date();
  return <AdminHome name={visitor.name} home={await schoolHome(visitor.schoolId, now)} now={now} />;
}
