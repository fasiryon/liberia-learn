import type { ReactNode } from "react";
import { getOptionalUser } from "@/lib/auth";
import { PlatformAdminProvider } from "@/components/admin/PlatformAdmin";

export default async function CurriculumLayout({ children }: { children: ReactNode }) {
  const user = await getOptionalUser();
  return <PlatformAdminProvider value={user?.role === "ADMIN" && user.isPlatformAdmin === true}>{children}</PlatformAdminProvider>;
}
