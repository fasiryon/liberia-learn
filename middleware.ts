// middleware.ts
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { isMoeAuthorized, roleDefaultPortal } from "@/lib/moe/routeGuard";
import {
  getStepUpCallbackUrl,
  hasRecentPrivilegedStepUp,
  isPrivilegedAccount,
  isPrivilegedMfaEnforced,
  isSensitivePrivilegedRequest,
} from "@/lib/auth/privilegedIdentity";
import { buildContentSecurityPolicy } from "@/lib/security/contentSecurityPolicy";
import { trustedIngressOrigin, withTrustedOrigin } from "@/lib/security/appOrigin";
import { assertReviewReadScope } from "@/lib/curriculum/review/access";
import { SESSION_ADMITTED_HEADER, sessionClaimsFailure } from "@/lib/auth/sessionClaims";
import {isLearningPreviewEnabled} from "@/lib/curriculum/v4/previewFlag";
import {previewAutomationDisabled,isCronNamespace} from "@/lib/previewSideEffects";

const PUBLIC_PATHS = [
  "/",
  "/login",
  "/enroll",
  "/api/enroll",
  "/onboard/accept",
  "/api/onboard/accept",
  "/api/auth",
  "/forgot-password",
  "/reset-password",
  "/api/auth/forgot-password",
  "/api/auth/reset-password",
  "/api/canva/auth",
  "/api/canva/callback",
  "/pilot-preview",
  "/legal",
  "/privacy",
  "/terms",
  "/data-policy",
  "/contact",
  "/help",
  "/offline",
  "/register",
  "/guardian/register",
  "/share/certificate",
  "/verify",
  "/api/certificates",
  // Student design preview (synthetic DEMO lessons, no API calls or writes): dev builds only.
  // The page itself also 404s in production unless STUDENT_DESIGN_PREVIEW=1.
  ...(process.env.NODE_ENV !== "production" ? ["/design-preview"] : []),
  // Candidate lesson diagrams (unreleased static SVGs) shown by the lab review harness: dev builds only.
  ...(process.env.NODE_ENV !== "production" ? ["/curriculum-candidates"] : []),
];

function isPublicPath(pathname: string) {
  if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"))) return true;
  return false;
}

const PORTAL_ROLES: Array<{ prefix: string; roles: string[] }> = [
  { prefix: "/student", roles: ["STUDENT"] },
  { prefix: "/teacher", roles: ["TEACHER", "ADMIN"] },
  { prefix: "/guardian", roles: ["GUARDIAN"] },
];

/** Returns the caller's own portal when they open another role's portal page. */
export function portalRoleRedirect(
  pathname: string,
  token: { role?: string; isPlatformAdmin?: boolean } | null
): string | null {
  if (!token || token.isPlatformAdmin) return null;
  const portal = PORTAL_ROLES.find((p) => pathname === p.prefix || pathname.startsWith(p.prefix + "/"));
  if (!portal) return null;
  if (portal.roles.includes(token.role ?? "")) return null;
  const home = roleDefaultPortal(token.role);
  // Never bounce into the portal being denied (avoids redirect loops).
  if (home === "/login" || home === portal.prefix || home.startsWith(portal.prefix + "/")) return "/unauthorized";
  return home;
}

/**
 * U1: getToken checks only the signature and the JWT exp. A token is admitted only if it also carries the current
 * session contract (string id, numeric authTime and credStamp) and is within its role's absolute lifetime (30 d
 * ordinary, 8 h privileged). Claims only, no database (Edge runtime); revocation itself is enforced server-side on
 * every getServerSession/requireUser call. A refused token is treated as no session and its cookie is cleared.
 */
async function readAdmissibleToken(req: NextRequest): Promise<{ token: Record<string, unknown> | null; refused: boolean }> {
  let token: Awaited<ReturnType<typeof getToken>>;
  try {
    token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
  } catch {
    // A malformed cookie (next-auth 4.24.14 throws; 4.24.15 returns null) is refused, never an error or an admission.
    return { token: null, refused: true };
  }
  if (!token) return { token: null, refused: false };
  if (sessionClaimsFailure(token as Record<string, unknown>)) return { token: null, refused: true };
  return { token: token as Record<string, unknown>, refused: false };
}

const SESSION_COOKIE = /^(__Secure-)?next-auth\.session-token(\.\d+)?$/;

function clearSessionCookies<T extends NextResponse>(req: NextRequest, res: T): T {
  for (const { name } of req.cookies.getAll()) {
    if (SESSION_COOKIE.test(name)) {
      res.cookies.set(name, "", { maxAge: 0, expires: new Date(0), path: "/", httpOnly: true, sameSite: "lax", secure: name.startsWith("__Secure-") });
    }
  }
  return res;
}

/** Fetch Metadata: the browser is loading a top-level document (link, typed URL, form submit), not fetch()/XHR. */
function isDocumentNavigation(req: NextRequest): boolean {
  return req.headers.get("sec-fetch-mode") === "navigate" && req.headers.get("sec-fetch-dest") === "document";
}

function privilegedStepUpResponse(req: NextRequest, token: Record<string, unknown>) {
  if (!isPrivilegedMfaEnforced()) return null;
  if (!isSensitivePrivilegedRequest(req.nextUrl.pathname, req.method)) return null;
  if (!isPrivilegedAccount(token as any)) return null;
  if (hasRecentPrivilegedStepUp(token as any)) return null;

  const stepUpUrl = getStepUpCallbackUrl(req.nextUrl.pathname, req.nextUrl.search, {
    referer: req.headers.get("referer"),
    appOrigin: trustedIngressOrigin(req),
  });
  // A document navigation (a plain link or form post to a gated endpoint) would otherwise show raw 428 JSON. Send the
  // browser to step-up with 303 (a form body is dropped: the action is never replayed). Fetch callers keep the 428.
  if (isDocumentNavigation(req)) {
    const res = NextResponse.redirect(withTrustedOrigin(new URL(stepUpUrl, req.nextUrl)), 303);
    res.headers.set("Cache-Control", "no-store");
    return res;
  }
  return NextResponse.json(
    { ok: false, error: "Step-up authentication required", code: "PRIVILEGED_STEP_UP_REQUIRED", stepUpUrl },
    { status: 428 }
  );
}

export async function middleware(req: NextRequest) {
  if (!trustedIngressOrigin(req)) return new NextResponse(null, { status: 403, headers: { "Cache-Control": "no-store" } });
  const { pathname } = req.nextUrl;
  const nonce = crypto.randomUUID().replaceAll("-", "");
  const csp = buildContentSecurityPolicy(nonce);
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  // Only middleware may assert that it admitted this request on a session token.
  requestHeaders.delete(SESSION_ADMITTED_HEADER);
  const finalize = <T extends NextResponse>(response: T): T => {
    response.headers.set("Content-Security-Policy", csp);
    if (pathname === "/lab-review" || pathname.startsWith("/lab-review/")) {
      response.headers.set("Cache-Control", "private, no-store");
      response.headers.append("Vary", "Cookie");
    }
    return response;
  };
  const next = () => finalize(NextResponse.next({ request: { headers: requestHeaders } }));
  const admit = () => {
    requestHeaders.set(SESSION_ADMITTED_HEADER, "1");
    return next();
  };
  let refusedToken = false;
  const readToken = async () => {
    const result = await readAdmissibleToken(req);
    refusedToken = result.refused;
    return result.token;
  };
  // A refused token's cookie is cleared on the refusal response so the browser stops presenting it.
  const deny = <T extends NextResponse>(response: T): T => finalize(refusedToken ? clearSessionCookies(req, response) : response);

  // A missing integration key is not a disable switch. All direct cron requests
  // are refused in deployed Preview before public-path exemptions or work.
  if(previewAutomationDisabled()&&isCronNamespace(pathname)){
    return finalize(NextResponse.json({error:"Preview automation is disabled"},{status:401,headers:{"Cache-Control":"private, no-store"}}));
  }

  // Conceal an inactive pilot before the generic sign-in redirect/token parser.
  // Enabling the flag still leaves every existing authentication/admission gate.
  const previewNamespace=pathname==="/learn/day"||pathname==="/learn/preview"||pathname.startsWith("/learn/preview/")||
    pathname==="/api/student/learning-preview"||pathname.startsWith("/api/student/learning-preview/");
  if(previewNamespace&&!isLearningPreviewEnabled({V4_LEARNING_PREVIEW_ENABLED:process.env.V4_LEARNING_PREVIEW_ENABLED})){
    return finalize(new NextResponse(null,{status:404,headers:{"Cache-Control":"private, no-store","Vary":"Cookie"}}));
  }

  // Draft review includes restricted learner projections and media. Authorize before any read,
  // including in development, and never admit this namespace in a deployed runtime.
  if (pathname === "/lab-review" || pathname.startsWith("/lab-review/")) {
    if (process.env.NODE_ENV === "production" || process.env.VERCEL || process.env.LAB_REVIEW_HARNESS !== "1") return finalize(new NextResponse(null, { status: 404 }));
    const token = await readToken();
    if (!token || typeof token.id !== "string" || typeof token.role !== "string") return deny(new NextResponse(null, { status: 404 }));
    try { assertReviewReadScope({ id: token.id, role: token.role, isPlatformAdmin: token.isPlatformAdmin === true }, null); }
    catch { return finalize(new NextResponse(null, { status: 404 })); }
    return admit();
  }

  // Public-folder files do not inherit the preview page's production 404.
  // Match Next's decoded filesystem path too, before any authenticated bypass.
  let assetPath = pathname;
  try { assetPath = decodeURIComponent(pathname); } catch { /* Next rejects malformed paths. */ }
  if ((process.env.NODE_ENV === "production" || process.env.VERCEL) &&
      (assetPath === "/curriculum-candidates" || assetPath.startsWith("/curriculum-candidates/"))) {
    return finalize(new NextResponse(null, { status: 404, headers: { "Cache-Control": "private, no-store" } }));
  }

  // /moe/login is always public; the page renders portal availability inline.
  if (pathname === "/moe/login") {
    return next();
  }

  // /api/admin/* and /api/platform/* authentication backstop. This is
  // deliberately authentication-only, not role-gated: unlike the page
  // routes below, several of these API routes are legitimately callable by
  // non-ADMIN/non-platform-admin roles (e.g. a TEACHER approving a
  // TEACHER-scoped item via lib/autonomous/actions/approvalDecisionService.ts),
  // with the correct, sometimes record-scoped, authorization already
  // enforced inside each route/service. A blanket role gate here would
  // silently break those flows. Checked before isPublicPath below so a
  // future PUBLIC_PATHS edit can't accidentally exempt this namespace.
  if (pathname.startsWith("/api/admin/") || pathname.startsWith("/api/platform/")) {
    const token = await readToken();
    if (!token) {
      return deny(NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 }));
    }
    const stepUpResponse = privilegedStepUpResponse(req, token as any);
    if (stepUpResponse) return finalize(stepUpResponse);
    return admit();
  }

  // Protected portals. Single getToken call.
  // /moe/* requires MOE_OFFICIAL or isPlatformAdmin.
  // /admin/* requires ADMIN or isPlatformAdmin.
  // /platform/* requires isPlatformAdmin.
  const isPortalRoute =
    pathname.startsWith("/moe/") ||
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    pathname === "/platform" ||
    pathname.startsWith("/platform/") ||
    pathname === "/district" ||
    pathname.startsWith("/district/");

  if (isPortalRoute) {
    const token = await readToken();

    if (pathname.startsWith("/moe/")) {
      if (!token) {
        const url = req.nextUrl.clone();
        url.pathname = "/moe/login";
        return deny(NextResponse.redirect(withTrustedOrigin(url)));
      }
      if (!isMoeAuthorized(token as any)) {
        const url = req.nextUrl.clone();
        url.pathname = roleDefaultPortal((token as any).role);
        return finalize(NextResponse.redirect(withTrustedOrigin(url)));
      }
      return admit();
    }

    // /admin/*, /platform/* and /district/* unauthenticated requests go to /login.
    if (!token) {
      const url = req.nextUrl.clone();
      url.pathname = "/login";
      url.searchParams.set("next", pathname);
      return deny(NextResponse.redirect(withTrustedOrigin(url)));
    }

    if (pathname === "/admin" || pathname.startsWith("/admin/")) {
      if ((token as any).role !== "ADMIN" && !(token as any).isPlatformAdmin) {
        const url = req.nextUrl.clone();
        url.pathname = "/unauthorized";
        return finalize(NextResponse.redirect(withTrustedOrigin(url)));
      }
      return admit();
    }

    // CoS-F-DA1: role gate only; the page and any API re-check the governed district assignment server-side.
    if (pathname === "/district" || pathname.startsWith("/district/")) {
      if ((token as any).role !== "DISTRICT_ADMIN") {
        const url = req.nextUrl.clone();
        url.pathname = "/unauthorized";
        return finalize(NextResponse.redirect(withTrustedOrigin(url)));
      }
      return admit();
    }

    if (pathname === "/platform" || pathname.startsWith("/platform/")) {
      if (!(token as any).isPlatformAdmin) {
        const url = req.nextUrl.clone();
        url.pathname = "/unauthorized";
        return finalize(NextResponse.redirect(withTrustedOrigin(url)));
      }
      return admit();
    }
  }
  // Allow Next internals/static + health checks
  if (
    pathname.startsWith("/_next") ||
    pathname === "/favicon.ico" ||
    pathname === "/manifest.json" ||
    pathname === "/sw.js" ||
    pathname === "/offline.html" ||
    pathname.startsWith("/icons/") ||
    pathname.startsWith("/screenshots/") ||
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml" ||
    pathname.startsWith("/assets") ||
    pathname.startsWith("/public") ||
    pathname.startsWith("/api/health") ||
    pathname === "/api/healthz"
  ) {
    return next();
  }

  // Cron routes authenticate themselves via a CRON_SECRET Bearer header, not
  // a NextAuth session - Vercel's scheduler (and any Bearer-token caller,
  // e.g. Ops Sentinel's retryCron) never carries a session cookie, so the
  // getToken() check below would 401 every invocation before it ever reaches
  // the route's own CRON_SECRET verification. Every route.ts under these two
  // prefixes independently checks CRON_SECRET - confirmed for all 24 routes
  // before adding this bypass.
  if (pathname.startsWith("/api/cron/") || pathname.startsWith("/api/crons/")) {
    return next();
  }

  // Allow public paths
  if (isPublicPath(pathname)) {
    return next();
  }

  // Require auth for everything else
  const token = await readToken();
  if (!token) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    if (req.nextUrl.pathname.startsWith("/api/")) {
      return deny(NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 }));
    }
    return deny(NextResponse.redirect(withTrustedOrigin(url)));
  }

  const stepUpResponse = privilegedStepUpResponse(req, token as any);
  if (stepUpResponse) return finalize(stepUpResponse);

  // Defense-in-depth portal role gates. Every page and API still enforces its
  // own authorization; this keeps a page that forgets to check from rendering
  // another role's portal. Platform admins may open any portal.
  const portalRedirect = portalRoleRedirect(pathname, token as any);
  if (portalRedirect) {
    const url = req.nextUrl.clone();
    url.pathname = portalRedirect;
    url.search = "";
    return finalize(NextResponse.redirect(withTrustedOrigin(url)));
  }

  if (
    (token as any).role === "STUDENT" &&
    (token as any).mustChangePIN === true &&
    pathname !== "/student/change-pin" &&
    !pathname.startsWith("/api/student/change-pin")
  ) {
    const url = req.nextUrl.clone();
    url.pathname = "/student/change-pin";
    return finalize(NextResponse.redirect(withTrustedOrigin(url)));
  }

  if (
    (token as any).role === "TEACHER" &&
    (token as any).mustChangePIN === true &&
    pathname !== "/teacher/change-password" &&
    !pathname.startsWith("/api/teacher/change-password")
  ) {
    const url = req.nextUrl.clone();
    url.pathname = "/teacher/change-password";
    return finalize(NextResponse.redirect(withTrustedOrigin(url)));
  }

  return admit();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
