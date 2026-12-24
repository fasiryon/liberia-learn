/**
 * G3 step-up clock (Atlas REVISE 12-17). mfaVerifiedAt was the callback receipt time, so a token whose auth_time was
 * already up to AUTH0_AUTH_TIME_MAX_AGE_SECONDS old silently extended the step-up window measured from the actual
 * authentication. The step-up timestamp is now the EARLIER of the verified IdP authentication time and receipt time
 * (receipt bounds a token dated slightly in the future within the allowed skew). The separate pre-read revocation
 * clock (authTime = Date.now() before the account read) is unchanged.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hasRecentPrivilegedStepUp, privilegedStepUpVerifiedAt } from "@/lib/auth/privilegedIdentity";

const RECEIVED = Date.UTC(2026, 11, 17, 12, 0, 0);
const admin = (mfaVerifiedAt: number) => ({
  role: "ADMIN", authProvider: "auth0", mfaVerifiedAt, assuranceExpiresAt: RECEIVED + 12 * 3600_000,
});

describe("privilegedStepUpVerifiedAt", () => {
  it("is the IdP authentication time when that is earlier than receipt", () => {
    expect(privilegedStepUpVerifiedAt(RECEIVED - 250_000, RECEIVED)).toBe(RECEIVED - 250_000);
  });
  it("is the receipt time when the IdP time is slightly in the future (allowed skew)", () => {
    expect(privilegedStepUpVerifiedAt(RECEIVED + 30_000, RECEIVED)).toBe(RECEIVED);
  });
  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1])("an unusable authentication time (%s) falls back to receipt, never later", (bad) => {
    expect(privilegedStepUpVerifiedAt(bad, RECEIVED)).toBe(RECEIVED);
  });
});

describe("step-up window boundary is measured from the actual authentication", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("a token authenticated 250 s before receipt leaves only max_age - 250 s of step-up", () => {
    vi.stubEnv("PRIVILEGED_STEP_UP_MAX_AGE_SECONDS", "600");
    const verifiedAt = privilegedStepUpVerifiedAt(RECEIVED - 250_000, RECEIVED);
    expect(hasRecentPrivilegedStepUp(admin(verifiedAt), RECEIVED + 350_000)).toBe(true);  // exactly 600 s since authentication
    expect(hasRecentPrivilegedStepUp(admin(verifiedAt), RECEIVED + 350_001)).toBe(false); // 1 ms past
  });

  it("the old receipt-time stamp would have granted the extra 250 s (the defect this closes)", () => {
    vi.stubEnv("PRIVILEGED_STEP_UP_MAX_AGE_SECONDS", "600");
    expect(hasRecentPrivilegedStepUp(admin(RECEIVED), RECEIVED + 350_001)).toBe(true);
    expect(hasRecentPrivilegedStepUp(admin(privilegedStepUpVerifiedAt(RECEIVED - 250_000, RECEIVED)), RECEIVED + 350_001)).toBe(false);
  });
});

describe("WIRING", () => {
  const src = readFileSync("lib/auth.ts", "utf8");
  it("the Auth0 signIn branch stamps mfaVerifiedAt from privilegedStepUpVerifiedAt(authenticatedAt, receipt)", () => {
    expect(src).toMatch(/mfaVerifiedAt:\s*privilegedStepUpVerifiedAt\(\s*authTimeAssurance\.authenticatedAt\.getTime\(\),\s*now\.getTime\(\)\s*\)/);
    expect(src).not.toMatch(/authProvider:\s*"auth0",\s*\n\s*mfaVerifiedAt:\s*now\.getTime\(\)/);
  });
  it("the pre-read revocation clock is preserved", () => {
    expect(src).toMatch(/const authTime = Date\.now\(\); \/\/ before the account read/);
  });
});
