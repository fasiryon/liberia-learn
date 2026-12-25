import { cookies } from "next/headers";
import { FrontPage } from "@/components/public/FrontPage";
import { STUDENT_MODE_COOKIE, studentMode } from "@/lib/student/schoolTheme";

export default function HomePage() {
  return <FrontPage initialMode={studentMode(cookies().get(STUDENT_MODE_COOKIE)?.value)} />;
}
