import { redirect } from "next/navigation";
import { isGuardianPortalEnabled } from "@/lib/serverFlags";

export default function GuardianPage() {
  redirect(isGuardianPortalEnabled() ? "/guardian/dashboard" : "/login");
}
