import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import type { RouterOptions, RouterResult } from "./routedCompletion";

export type PinnedProvider = "anthropic" | "openai" | "grok";
export function isPinnedProvider(value: unknown): value is PinnedProvider {
  return value === "anthropic" || value === "openai" || value === "grok";
}
/**
 * T2 ruling 2026-12-22: these pins are for mocked evaluation until Atlas accepts them and a paid check passes. Prices were
 * read from the vendor pages on that day. The spend ledger hashes this table, so any change refuses every older ledger.
 * Groq was removed: it hosts models from other families, which would blur author and reviewer independence.
 * grok is inactive: it names an independent family for offline runs, and completePinned refuses to call it.
 */
export const PINNED_MODELS = {
  anthropic: { model: "claude-sonnet-5-5", family: "claude", input: 2, output: 10, key: "ANTHROPIC_API_KEY", effort: "high", active: true },
  openai: { model: "gpt-6-luna", family: "gpt", input: 0.1, output: 0.5, key: "OPENAI_API_KEY", effort: "none", active: true },
  grok: { model: "grok-4.3", family: "grok", input: 1.25, output: 2.5, key: "XAI_API_KEY", effort: "none", active: false },
} as const;
/** Longest reply any step may ask for. A whole lesson is the one longer document: our own Grade 4 lessons come to about 6,500 to 11,700 tokens. */
export const MAX_OUTPUT_TOKENS = 8000, LESSON_MAX_OUTPUT_TOKENS = 16_000;
export const outputTokenCeiling = (promptKey: string | null | undefined) => promptKey === "curriculum.v2.lesson" ? LESSON_MAX_OUTPUT_TOKENS : MAX_OUTPUT_TOKENS;
/** Exact names only. The 12 paid gpt-6-luna replies of 2026-12-22 all returned this name; anything else is refused as unproven. */
export function matchesPinnedModel(provider: PinnedProvider, model: string): boolean {
  return model === PINNED_MODELS[provider].model;
}

/** Why a billed reply must not be used as an answer. Only a normal end is usable: an unknown or missing reason is "incomplete". */
export type UnusableReply = "truncated" | "refused" | "empty" | "incomplete";
/** The caller settles the cost first, then refuses the content when `unusable` is set. */
export type PinnedReply = RouterResult & { unusable?: UnusableReply };
/** Each provider's own words only: a reason that belongs to another provider is not a known success. */
const STOP_REASONS: Record<"anthropic" | "openai", Record<string, UnusableReply | "done">> = {
  anthropic: { end_turn: "done", stop_sequence: "done", max_tokens: "truncated", model_context_window_exceeded: "truncated", refusal: "refused" },
  openai: { stop: "done", length: "truncated", content_filter: "refused" },
};
/** Another model answered, or the reply names none. The price is unknown, so the spend ledger must stop all paid work. */
export class PinnedModelMismatch extends Error {
  constructor(readonly provider: PinnedProvider) { super(`provider_model_mismatch:${provider}`); }
}
/** Runs before usage or content is read, so a second fault in the same reply cannot hide this one. */
function assertPinnedReply(provider: PinnedProvider, reply: { model?: unknown } | null | undefined) {
  if (typeof reply?.model !== "string" || !matchesPinnedModel(provider, reply.model)) throw new PinnedModelMismatch(provider);
}
function unusableReason(provider: "anthropic" | "openai", stop: string | null | undefined, content: string, refusal?: string | null): UnusableReply | undefined {
  if (refusal) return "refused";
  const reason = stop && Object.hasOwn(STOP_REASONS[provider], stop) ? STOP_REASONS[provider][stop] : "incomplete";
  return reason === "done" ? (content.trim() ? undefined : "empty") : reason;
}

/** Explicit routing has no fallback, circuit-breaker substitute, or hidden SDK retry. */
/**
 * Optional explicit network for a caller that must pin its recipient (Atlas A11, 12-13: the factory canary). When given,
 * the SDK client is constructed with this baseURL and fetch, so OPENAI_BASE_URL / ANTHROPIC_BASE_URL cannot reroute it.
 * Callers that omit it keep today's behaviour unchanged.
 */
export type PinnedNetwork = { baseURL: string; fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response> };
export async function completePinned(opts: RouterOptions & { provider: PinnedProvider }, network?: PinnedNetwork,
  /** apiKey: used instead of the environment, so concurrent calls never share a mutable key. timeoutMs: this request's own abort. */
  call: { apiKey?: string; timeoutMs?: number } = {}): Promise<PinnedReply> {
  const config = PINNED_MODELS[opts.provider];
  if (!config) throw new Error("provider_pin_invalid");
  if (!config.active) throw new Error(`provider_pin_inactive:${opts.provider}`);
  const apiKey = call.apiKey ?? process.env[config.key];
  if (!apiKey) throw new Error(`provider_key_missing:${opts.provider}`);
  if (opts.modelOverride && opts.modelOverride !== config.model) throw new Error("pinned_model_cost_unregistered");
  const maxTokens = opts.maxTokens ?? 512;
  if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > outputTokenCeiling(opts.aiUsage?.promptKey)) throw new Error("provider_token_limit_invalid");
  let content: string;
  let model: string;
  let inputTokens: number;
  let outputTokens: number;
  let unusable: UnusableReply | undefined;
  const timeoutMs = call.timeoutMs ?? 30_000;
  // Both SDKs stop their own timer when the reply's headers arrive, so a slow body could outlive the limit. The signal covers the whole reply.
  const wholeReply = { signal: AbortSignal.timeout(timeoutMs) };
  /** Says "timed out" whichever timer fired first. An answer from the provider (it has a status) keeps its own error. */
  const inTime = async <T>(reply: PromiseLike<T>): Promise<T> => {
    try { return await reply; } catch (error) {
      if (!wholeReply.signal.aborted || (error as { status?: number } | null)?.status !== undefined) throw error;
      throw new Error(`Request timed out after ${timeoutMs} ms.`, { cause: error });
    }
  };
  const settings = { apiKey, maxRetries: 0, timeout: timeoutMs, ...(network ? { baseURL: network.baseURL, fetch: network.fetch } : {}) };
  if (opts.provider === "anthropic") {
    const result = await inTime(new Anthropic(settings).messages.create({
      model: config.model, max_tokens: maxTokens,
      // No up-front thinking: it would use the same output limit as the lesson. This SDK version does not type the value yet.
      thinking: { type: "between_tools" } as unknown as Anthropic.ThinkingConfigParam, output_config: { effort: PINNED_MODELS.anthropic.effort },
      system: opts.messages.filter(message => message.role === "system").map(message => message.content).join("\n"),
      messages: opts.messages.flatMap(message => message.role === "system" ? [] : [{ role: message.role, content: message.content }]),
    }, wholeReply));
    assertPinnedReply("anthropic", result);
    content = (Array.isArray(result.content) ? result.content : []).flatMap(block => block.type === "text" ? [block.text] : []).join("");
    unusable = unusableReason("anthropic", result.stop_reason, content);
    model = result.model;
    inputTokens = result.usage?.input_tokens;
    outputTokens = result.usage?.output_tokens;
  } else {
    // Reasoning tokens count against max_completion_tokens and are billed as output, so effort is always sent.
    const result = await inTime(new OpenAI(settings).chat.completions.create({ model: config.model, messages: opts.messages, max_completion_tokens: maxTokens,
      reasoning_effort: PINNED_MODELS.openai.effort, ...(opts.responseFormat !== "json" ? {} : { response_format: opts.responseSchema
        ? { type: "json_schema" as const, json_schema: { ...opts.responseSchema, strict: true } } : { type: "json_object" as const } }) }, wholeReply));
    assertPinnedReply("openai", result);
    const choice = result.choices?.[0];
    content = choice?.message?.content ?? "";
    unusable = unusableReason("openai", choice?.finish_reason, content, (choice?.message as { refusal?: string | null } | undefined)?.refusal);
    model = result.model;
    inputTokens = result.usage?.prompt_tokens;
    outputTokens = result.usage?.completion_tokens;
  }
  if (![inputTokens, outputTokens].every(value => Number.isInteger(value) && value >= 0)) throw new Error("provider_usage_missing");
  return { content, ...(unusable ? { unusable } : {}), model, tier: "smart", inputTokens, outputTokens,
    estimatedCostUSD: (inputTokens * config.input + outputTokens * config.output) / 1e6 };
}
