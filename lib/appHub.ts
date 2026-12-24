import type { SessionUser } from "@/lib/auth";

export function resolveAppRedirect(user: SessionUser): string {
  if (user.isPlatformAdmin) return "/platform";
  // CoS-F-DA1: district admins have their own portal, gated by requireDistrictPortalUser (governed assignment).
  if (user.role === "DISTRICT_ADMIN") return "/district";
  switch (user.role) {
    case "ADMIN":
      return "/admin";
    case "TEACHER":
      return "/teacher";
    case "GUARDIAN":
      return "/guardian";
    default:
      return "/dashboard";
  }
}
