import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { getOptionalUser } from "@/lib/auth";

/** For the layouts of LiberiaLearn's own tools: anybody else is sent back to their school's home. */
export default async function PlatformOnly({ children }: { children: ReactNode }) {
  if ((await getOptionalUser())?.isPlatformAdmin !== true) redirect("/admin");
  return <>{children}</>;
}
