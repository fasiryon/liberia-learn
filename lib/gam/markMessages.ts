/** What a teacher reads when the server refuses a mark or an AI review. Codes come from the homework grade and review routes. */
const NOT_NOW = "Marks cannot be saved right now, and nothing was changed. Please tell your administrator.";
const MESSAGES: Record<string, string> = {
  MARK_CHANGED: "This mark changed after you opened the page. Reload the page to see the current mark.",
  RECORDS_V2_GOVERNED: "This is a demo school. Homework cannot be marked here yet.",
  RECORDS_DEMO_CONFIG_INVALID: NOT_NOW,
  RECORDS_REFUSAL_AUDIT_UNAVAILABLE: NOT_NOW,
};

export function markRefusalMessage(data: unknown, fallback: string): string {
  const { code, error } = (data ?? {}) as { code?: unknown; error?: unknown };
  return MESSAGES[String(code)] ?? MESSAGES[String(error)] ?? (typeof error === "string" && error ? error : fallback);
}
