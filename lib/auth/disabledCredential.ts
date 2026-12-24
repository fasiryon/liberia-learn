/** Single source of the disabled-credential marker. Dependency-free so seed scripts (run outside Next) can import it. */
export const DISABLED_CREDENTIAL = "!disabled";
export const isDisabledCredential = (hashedPwd: unknown): boolean =>
  typeof hashedPwd === "string" && hashedPwd.startsWith(DISABLED_CREDENTIAL);
