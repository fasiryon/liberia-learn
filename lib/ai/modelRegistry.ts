/**
 * One list of the AI models this platform calls: price, request shape, shutdown date and evidence.
 * Vendor pages were read on 2026-12-22. Re-read them before you change a price or a date.
 *
 * CHAT_ROUTE says which chat models are used, in order. Only VALIDATED models may be in it. A CANDIDATE is described here
 * but has not passed the paid model check. To replace a model: validate the new one, then put it in the route.
 * The content factory keeps its own pins, because its spend ledger hashes them.
 */
export type ModelProvider = "openai" | "groq" | "grok";
export type ReasoningEffort = "none" | "low" | "medium" | "high";
export type RegisteredModel = {
  provider: ModelProvider;
  /** Who made the model. Not always the host: Groq serves models made by Meta and by OpenAI. */
  family: "gpt" | "llama" | "grok";
  /** USD per one million tokens. */
  input: number;
  output: number;
  limitField: "max_tokens" | "max_completion_tokens";
  /** Sent on every request when set. Reasoning uses the output limit, so a vendor default is never relied on. */
  effort?: ReasoningEffort;
  /** Other names the provider returns for this exact model. Any other name in a reply is version drift. */
  servedAs?: readonly string[];
  vision?: true;
  status: "VALIDATED" | "CANDIDATE" | "CLOSED";
  /** Date of the validation run. Evidence: artifacts/v4-coordination/model-validation-20261222. */
  validatedOn?: string;
  /** First day on which calls are expected to fail or to be served by another model (YYYY-MM-DD). */
  shutdownOn?: string;
};

export const MODEL_REGISTRY = {
  "gpt-6-luna": { provider: "openai", family: "gpt", input: 0.1, output: 0.5, limitField: "max_completion_tokens", effort: "none", vision: true, status: "VALIDATED", validatedOn: "2026-12-22" },
  "gpt-5.6-luna": { provider: "openai", family: "gpt", input: 0.2, output: 1.2, limitField: "max_completion_tokens", effort: "none", vision: true, status: "VALIDATED", validatedOn: "2026-12-22" },
  "gpt-4o-mini": { provider: "openai", family: "gpt", input: 0.15, output: 0.6, limitField: "max_tokens", servedAs: ["gpt-4o-mini-2024-07-18"], vision: true, status: "VALIDATED", validatedOn: "2026-12-22", shutdownOn: "2027-01-14" },
  "gpt-4o": { provider: "openai", family: "gpt", input: 2.5, output: 10, limitField: "max_tokens", vision: true, status: "VALIDATED", shutdownOn: "2027-01-14" },
  "openai/gpt-oss-20b": { provider: "groq", family: "gpt", input: 0.17, output: 0.36, limitField: "max_completion_tokens", effort: "low", status: "CANDIDATE" },
  "openai/gpt-oss-120b": { provider: "groq", family: "gpt", input: 0.33, output: 0.71, limitField: "max_completion_tokens", effort: "low", status: "CANDIDATE" },
  "grok-4.3": { provider: "grok", family: "grok", input: 1.25, output: 2.5, limitField: "max_completion_tokens", effort: "none", status: "CANDIDATE" },
  // Closed. Kept so that old usage records still show the right provider and price.
  "llama-3.1-8b-instant": { provider: "groq", family: "llama", input: 0.1, output: 0.1, limitField: "max_tokens", status: "CLOSED", shutdownOn: "2026-08-16" },
  "llama-3.3-70b-versatile": { provider: "groq", family: "llama", input: 0.59, output: 0.79, limitField: "max_tokens", status: "CLOSED", shutdownOn: "2026-08-16" },
  "grok-3": { provider: "grok", family: "grok", input: 3, output: 15, limitField: "max_tokens", status: "CLOSED", shutdownOn: "2026-05-15" },
} as const satisfies Record<string, RegisteredModel>;
export type RegisteredModelName = keyof typeof MODEL_REGISTRY;

/** Chat models in the order they are tried. All are VALIDATED, and at least two must stay open for 30 days. */
export const CHAT_ROUTE: readonly RegisteredModelName[] = ["gpt-6-luna", "gpt-5.6-luna", "gpt-4o-mini"];

/** Other models the platform calls directly. They cannot be swapped by the chat route, but their dates are watched. */
export const OTHER_MODELS: Record<string, { provider: "openai" | "elevenlabs" | "anthropic" | "fal" | "higgsfield"; use: string; shutdownOn?: string; replacement?: string; /** USD for a million tokens, from the vendor's price page on 2026-12-27. */ input?: number; output?: number }> = {
  "text-embedding-3-small": { provider: "openai", use: "tutor search index", input: 0.02, output: 0 },
  "tts-1": { provider: "openai", use: "lesson narration", shutdownOn: "2027-01-06", replacement: "gpt-realtime-2.1-mini" },
  "gpt-realtime-2.1-mini": { provider: "openai", use: "lesson narration, Voice A" },
  "gpt-transcribe": { provider: "openai", use: "check of what a Voice A clip says" },
  eleven_turbo_v2: { provider: "elevenlabs", use: "teacher narration button" },
  "claude-sonnet-5-6": { provider: "anthropic", use: "Canva certificates", input: 2, output: 10 },
  "fal-ai/flux/schnell": { provider: "fal", use: "lesson illustrations" },
  "higgsfield-ai/soul/standard": { provider: "higgsfield", use: "certification film" },
};

export function findModel(name: string | null | undefined): RegisteredModel | null {
  return name && Object.hasOwn(MODEL_REGISTRY, name) ? MODEL_REGISTRY[name as RegisteredModelName] : null;
}

/** The output limit and effort fields this model accepts. An unregistered override keeps the older field. */
export function outputLimitFields(name: string, maxTokens: number): { max_tokens?: number; max_completion_tokens?: number; reasoning_effort?: ReasoningEffort } {
  const model = findModel(name);
  return { [model?.limitField ?? "max_tokens"]: maxTokens, ...(model?.effort ? { reasoning_effort: model.effort } : {}) };
}

/** An unregistered model is charged at the dearest registered rate, so budgets never under-count it. */
export function estimateModelCostUsd(name: string, inputTokens: number, outputTokens: number): number {
  const all = Object.values(MODEL_REGISTRY);
  const other = Object.hasOwn(OTHER_MODELS, name) ? OTHER_MODELS[name] : null;
  const rate = findModel(name) ?? (other?.input !== undefined && other.output !== undefined ? { input: other.input, output: other.output } : null) ?? { input: Math.max(...all.map(m => m.input)), output: Math.max(...all.map(m => m.output)) };
  return (inputTokens * rate.input + outputTokens * rate.output) / 1_000_000;
}

export const isClosed = (name: string, today: string): boolean => {
  const closes = findModel(name)?.shutdownOn ?? OTHER_MODELS[name]?.shutdownOn;
  return closes !== undefined && closes <= today;
};
/** The chat models to try now: in route order, without those that have closed or lack a needed capability. */
export function openChatRoute(today: string, needs: { vision?: boolean } = {}): RegisteredModelName[] {
  return CHAT_ROUTE.filter(name => !isClosed(name, today) && (!needs.vision || findModel(name)?.vision));
}

/** A model may be called only if it is registered, has passed the paid check, and is still open. Overrides follow the same rule. */
export const isCallable = (name: string, today: string): boolean => findModel(name)?.status === "VALIDATED" && !isClosed(name, today);
export const isServedModel = (asked: string, served: unknown): boolean => served === asked || (typeof served === "string" && Boolean(findModel(asked)?.servedAs?.includes(served)));

export type LifecycleWarning = { model: string; use: string; severity: "MEDIUM" | "HIGH"; message: string };
/** Retirement and readiness problems on `today`. `missing` holds models that a provider no longer lists. */
export function modelLifecycleWarnings(today: string, missing: readonly string[] = [], warnDays = 90): LifecycleWarning[] {
  const daysTo = (date: string) => Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  const warnings: LifecycleWarning[] = [];
  const used = [...CHAT_ROUTE.map(model => ({ model: model as string, use: "chat", ...findModel(model) as RegisteredModel })), ...Object.entries(OTHER_MODELS).map(([model, m]) => ({ model, ...m }))];
  for (const m of used) {
    if (missing.includes(m.model)) warnings.push({ model: m.model, use: m.use, severity: "HIGH", message: `${m.model} (${m.use}) is no longer listed by ${m.provider}.` });
    if (!m.shutdownOn) continue;
    const days = daysTo(m.shutdownOn);
    if (days <= warnDays) warnings.push({ model: m.model, use: m.use, severity: days <= 30 ? "HIGH" : "MEDIUM", message: `${m.model} (${m.use}) ${days <= 0 ? "closed" : "closes"} on ${m.shutdownOn}.` });
  }
  const lasting = CHAT_ROUTE.filter(name => { const closes = findModel(name)?.shutdownOn; return !missing.includes(name) && (!closes || daysTo(closes) > 30); });
  if (lasting.length < 2) warnings.push({ model: CHAT_ROUTE.join(", "), use: "chat", severity: lasting.length ? "MEDIUM" : "HIGH", message: `Only ${lasting.length} chat model(s) in the route will still be open in 30 days.` });
  if (new Set(CHAT_ROUTE.map(name => findModel(name)?.provider)).size < 2) warnings.push({ model: CHAT_ROUTE.join(", "), use: "chat", severity: "MEDIUM", message: "Every chat model in the route is from one provider, so an outage there stops AI features." });
  return warnings;
}

/** "unverified": the reply came from another model, had no valid usage, or gave no known reason for stopping. */
export type StopIssue = "truncated" | "refused" | "empty" | "unverified" | "unavailable";
/** Why a chat reply must not be treated as a complete answer, or null when it can be. */
export function chatStopIssue(choice: { finish_reason?: string | null; message?: { content?: string | null; refusal?: string | null } | null } | null | undefined): StopIssue | null {
  if (choice?.finish_reason === "content_filter" || choice?.message?.refusal) return "refused";
  if (choice?.finish_reason === "length") return "truncated";
  if (choice && choice.finish_reason !== "stop") return "unverified";
  return choice?.message?.content?.trim() ? null : "empty";
}
