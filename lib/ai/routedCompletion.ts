import { getOpenAIClientOrThrow } from "@/lib/ai/openaiClient";
import { checkBudget } from "@/lib/ai/budgetGuard";
import { recordDirectCall, requireAiLimit, type SpendContext } from "@/lib/ai/directSpend";
import {
  logAIInteraction,
  type AiBudgetFeature,
  type LogAIInteractionInput,
} from "@/lib/ai/interactionLog";
import { breakerFor } from "@/lib/ai/circuit-breaker";
import { randomUUID } from "crypto";
import { provenanceWritersEnabled } from "@/lib/curriculum/mutations/repository";
import { getPrompt } from "@/lib/ai/promptRegistry";
import { MODEL_REGISTRY, chatStopIssue, estimateModelCostUsd, findModel, isCallable, isServedModel, openChatRoute, outputLimitFields, type StopIssue } from "@/lib/ai/modelRegistry";
import { completePinned, PINNED_MODELS, type PinnedProvider, type UnusableReply } from "./pinnedCompletion";

let _groq: any = null;
function getGroq() {
  if (!_groq) {
    const Groq = require("groq-sdk").default ?? require("groq-sdk"); // eslint-disable-line
    _groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
  }
  return _groq;
}

export type Tier = "fast" | "smart";
export type Provider = PinnedProvider;

export type AiUsageContext = {
  route: string;
  feature: AiBudgetFeature;
  schoolId?: string | null;
  userId?: string | null;
  studentId?: string | null;
  subject?: string | null;
  strandKey?: string | null;
  requestType?: string | null;
  guidanceLevel?: string | null;
  contentId?: string | null;
  lessonId?: string | null;
  provider?: Provider | string | null;
  budgetFallbackContent?: string | null;
  promptKey?: string | null;
  promptVersion?: string | null;
  promptHash?: string | null;
  generationCorrelationId?: string | null;
  contentVersion?: string | null;
  assessmentVersion?: string | null;
  calculationVersion?: string | null;
  clientEventId?: string | null;
  originalTimestamp?: Date | string | null;
  syncReceivedAt?: Date | string | null;
  dedupeKey?: string | null;
  sourceEventId?: string | null;
  metadata?: Record<string, unknown> | null;
};

export interface RouterOptions {
  /** A pinned provider is asked once and fails closed. Without one, the shared route may try another model. */
  provider?: Provider;
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  maxTokens?: number;
  forceSmartTier?: boolean;
  aiUsage?: AiUsageContext;
  /** When set to "json", instructs the model to return only valid JSON (JSON mode). */
  responseFormat?: "json" | "text";
  /** Pinned OpenAI calls only: the provider itself refuses any field or label outside this schema. Counted in every cost bound. */
  responseSchema?: { name: string; schema: Record<string, unknown> };
  /** Tried first. Ignored unless the registry lists it as VALIDATED and open. */
  modelOverride?: string;
}

export interface RouterResult {
  content: string;
  tier: Tier;
  model: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUSD: number;
  budgetBlocked?: boolean;
  /**
   * Set when the reply is not a complete answer. JSON callers then get empty content, so parsing fails as it does for any
   * bad reply. Text callers get the partial text ("truncated") or the unavailable message, and must check this first.
   */
  stopIssue?: StopIssue;
  generationCorrelationId?: string;
  /** Names this one call in the cost record. A caller that writes its own record of the call passes it on, so the cost counts once. */
  callKey?: string;
}

function completionTimeoutMs(aiUsage?: AiUsageContext) {
  const requestType = aiUsage?.requestType ?? "";
  // Elite curriculum generation prompts are large (5000+ input tokens + long output).
  // Allow 4 minutes so Groq/OpenAI can complete without aborting mid-response.
  return requestType.startsWith("elite_curriculum_") ? 240_000 : 30_000;
}

const AI_UNAVAILABLE_MESSAGE =
  "I'm having trouble connecting right now. Please try again in a minute, or ask your teacher for help.";

const EMBEDDING_MODEL = "text-embedding-3-small";
const GROK_COMPLETIONS_ENDPOINT = "https://api.x.ai/v1/chat/completions";

type ProviderReply = { content: string; stopIssue: StopIssue | null; servedModel: unknown; inputTokens: unknown; outputTokens: unknown };
type ChatReply = { model?: string; choices?: Array<Parameters<typeof chatStopIssue>[0]>; usage?: { prompt_tokens?: number; completion_tokens?: number } | null };
function readReply(reply: ChatReply): ProviderReply {
  const choice = reply.choices?.[0];
  return {
    content: choice?.message?.content ?? "",
    stopIssue: chatStopIssue(choice),
    servedModel: reply.model,
    inputTokens: reply.usage?.prompt_tokens,
    outputTokens: reply.usage?.completion_tokens,
  };
}

/** One dispatched request that gave no usable answer, or whose cost is a guess. Codes only: provider text can hold prompt content. */
type Attempt = { model: string; code: string; maxCostUSD?: number };
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
/** The most this request can have cost: every byte a token, and the whole output limit used. */
const maxCost = (name: string, messages: RouterOptions["messages"], maxTokens: number) => estimateModelCostUsd(name, Buffer.byteLength(JSON.stringify(messages)) + 1024, maxTokens);
const failureCode = (error: unknown) => {
  const { status, name } = (error ?? {}) as { status?: unknown; name?: unknown };
  return isCount(status) ? `http_${status}` : name === "TimeoutError" || name === "AbortError" || name === "APIUserAbortError" ? "timeout" : "no_response";
};
/** Refused before any work: key, credit, permission, unknown model or rate limit. Anything else may have been billed. */
const mayBeBilled = (code: string) => !/^http_(401|402|403|404|429)$/.test(code);

const COMPLEX_KEYWORDS = [
  "essay",
  "analyze",
  "analyse",
  "compare",
  "contrast",
  "explain why",
  "how does",
  "evaluate",
  "discuss",
  "argue",
  "persuade",
  "write a",
  "prove",
  "derive",
  "calculate step",
  "step by step",
];

const SIMPLE_PATTERNS = [/^what is\b/i, /^who is\b/i, /^define\b/i, /^when did\b/i, /^where is\b/i];

function buildTelemetryInput(
  usage: AiUsageContext,
  completion: {
    inputTokens: number;
    outputTokens: number;
    estimatedCostUSD: number;
    model: string;
    tier: Tier;
    stopIssue?: StopIssue;
  },
  fallbackUsed: boolean,
  callKey: string,
  attempts: readonly Attempt[] = []
): LogAIInteractionInput {
  const registeredPrompt = usage.promptKey
    ? (() => {
        try {
          return getPrompt(usage.promptKey, usage.promptVersion ?? undefined);
        } catch {
          return null;
        }
      })()
    : null;
  return {
    route: usage.route,
    feature: usage.feature,
    schoolId: usage.schoolId ?? null,
    userId: usage.userId ?? null,
    studentId: usage.studentId ?? usage.userId ?? null,
    subject: usage.subject ?? null,
    strandKey: usage.strandKey ?? null,
    requestType: usage.requestType ?? null,
    guidanceLevel: usage.guidanceLevel ?? null,
    contentId: usage.contentId ?? null,
    lessonId: usage.lessonId ?? null,
    inputTokens: completion.inputTokens,
    outputTokens: completion.outputTokens,
    estimatedCostUSD: completion.estimatedCostUSD,
    model: completion.model,
    // Who answered, or was asked last; not who was requested.
    provider: findModel(completion.model)?.provider ?? findModel(attempts.at(-1)?.model)?.provider ?? usage.provider ?? null,
    tier: completion.tier,
    fallbackUsed,
    promptKey: usage.promptKey ?? null,
    promptVersion: usage.promptVersion ?? registeredPrompt?.version ?? null,
    promptHash: usage.promptHash ?? registeredPrompt?.hash ?? null,
    generationCorrelationId: usage.generationCorrelationId ?? null,
    contentVersion: usage.contentVersion ?? null,
    assessmentVersion: usage.assessmentVersion ?? null,
    calculationVersion: usage.calculationVersion ?? null,
    clientEventId: usage.clientEventId ?? null,
    originalTimestamp: usage.originalTimestamp ?? null,
    syncReceivedAt: usage.syncReceivedAt ?? null,
    dedupeKey: usage.dedupeKey ?? null,
    callKey,
    sourceEventId: usage.sourceEventId ?? null,
    metadata: completion.stopIssue || attempts.length
      ? { ...usage.metadata, ...(completion.stopIssue ? { stopIssue: completion.stopIssue } : {}), ...(attempts.length ? { attempts } : {}) }
      : usage.metadata ?? null,
    durable: usage.feature === "curriculum" && provenanceWritersEnabled(),
  };
}

export function classifyMessage(message: string): {
  tier: Tier;
  reason: string;
} {
  const trimmed = message.trim();
  const len = trimmed.length;

  if (len < 60 && SIMPLE_PATTERNS.some((p) => p.test(trimmed))) {
    return { tier: "fast", reason: "short_simple_pattern" };
  }

  if (len > 400) {
    return { tier: "smart", reason: "long_message" };
  }

  const lower = trimmed.toLowerCase();
  for (const kw of COMPLEX_KEYWORDS) {
    if (lower.includes(kw)) {
      return { tier: "smart", reason: `complex_keyword:${kw}` };
    }
  }

  if (len <= 200) {
    return { tier: "fast", reason: "default_short" };
  }

  return { tier: "smart", reason: "default_medium" };
}

/** One request to one model. Never substitutes another model: the caller does that, so it can record it. */
async function callModel(name: string, messages: RouterOptions["messages"], maxTokens: number, timeoutMs: number, responseFormat?: "json" | "text"): Promise<ProviderReply> {
  const signal = AbortSignal.timeout(timeoutMs);
  const provider = findModel(name)?.provider ?? "openai";
  const body = {
    model: name,
    messages,
    ...outputLimitFields(name, maxTokens),
    ...(responseFormat === "json" ? { response_format: { type: "json_object" as const } } : {}),
  };
  // For both SDKs these are request options; Groq rejects unknown fields in the body. No hidden SDK retry: every dispatch is recorded.
  if (provider === "groq") return readReply(await getGroq().chat.completions.create(body, { signal, maxRetries: 0 }));
  if (provider === "openai") return readReply(await getOpenAIClientOrThrow().chat.completions.create(body, { signal, maxRetries: 0 }));
  const response = await fetch(GROK_COMPLETIONS_ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.XAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw Object.assign(new Error("grok_request_failed"), { status: response.status });
  return readReply((await response.json()) as ChatReply);
}

const PROVIDER_KEYS = { openai: "OPENAI_API_KEY", groq: "GROQ_API_KEY", grok: "XAI_API_KEY" } as const;
const providerOf = (name: string) => findModel(name)?.provider ?? "openai";
/** An override goes first, then validated models of a requested provider, then the shared route. All must be callable. */
function modelsToTry(today: string, requestedProvider: string | undefined, modelOverride: string | undefined): string[] {
  const requested = Object.entries(MODEL_REGISTRY)
    .filter(([name, m]) => m.provider === requestedProvider && m.provider !== "openai" && isCallable(name, today))
    .map(([name]) => name);
  const override = modelOverride && isCallable(modelOverride, today) ? [modelOverride] : [];
  if (modelOverride && !override.length) console.warn("[routedCompletion] model override ignored: not a validated open model");
  return [...new Set([...override, ...requested, ...openChatRoute(today)])].filter(name => {
    const provider = providerOf(name);
    // The OpenAI client reports its own missing key.
    return provider === "openai" || Boolean(process.env[PROVIDER_KEYS[provider]]);
  });
}
const PINNED_STOP: Record<UnusableReply, StopIssue> = { truncated: "truncated", refused: "refused", empty: "empty", incomplete: "unverified" };
/** The named provider's one model, asked once. A failure is thrown: no other model answers in its place. */
async function askPinned(opts: RouterOptions & { provider: Provider }): Promise<RouterResult> {
  const { unusable, ...reply } = await completePinned(opts);
  return { ...reply, ...(unusable ? { stopIssue: PINNED_STOP[unusable] } : {}) };
}
/** Refused on this side, before anything was sent: these cannot cost money. */
const NOT_SENT = /^(provider_pin_|provider_key_missing:|provider_token_limit_invalid$|pinned_model_cost_unregistered$)/;
/** A pinned request that failed after it was sent may have been billed, so its highest possible cost counts towards the caps. */
async function recordPinnedFailure(usage: AiUsageContext, provider: Provider, messages: RouterOptions["messages"], maxTokens: number, tier: Tier, error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (NOT_SENT.test(message)) return;
  const known = PINNED_MODELS[provider].model, otherModel = message.startsWith("provider_model_mismatch:");
  const code = otherModel ? "served_model_mismatch" : message === "provider_usage_missing" ? "usage_missing" : message.startsWith("Request timed out") ? "timeout" : failureCode(error);
  const maxCostUSD = mayBeBilled(code) ? maxCost(otherModel ? "unregistered" : known, messages, maxTokens) : 0;
  // Its own key: under the job's ID alone, the paid reply of a repeated call would be dropped as a duplicate of this row.
  const callKey = `ai-call:${randomUUID()}`;
  try {
    await logAIInteraction(buildTelemetryInput(usage, { inputTokens: 0, outputTokens: 0, estimatedCostUSD: maxCostUSD, model: known, tier, stopIssue: "unavailable" }, false, callKey,
      [{ model: known, code, ...(maxCostUSD ? { maxCostUSD } : {}) }]));
  } catch (logError) { console.error("[routedCompletion] a possible charge was not recorded:", logError instanceof Error ? logError.message : String(logError)); }
}
/** Too little time left for another model to give a useful answer. */
const MIN_ATTEMPT_MS = 3_000;

function normalizeEmbeddingText(input: string): string {
  const normalized = input.toWellFormed().replace(/\u0000/g, "").replace(/\s+/g, " ").trim();
  if (!normalized) {
    throw new Error("Cannot generate embedding for empty input");
  }
  return normalized;
}

type RoutedEmbeddingOptions = {
  spend?: SpendContext;
  input: string | string[];
  model?: string;
};

type RoutedEmbeddingResult = {
  model: string;
  embedding: number[] | number[][];
};

export function routedEmbedding(
  opts: { input: string; model?: string }
): Promise<{ model: string; embedding: number[] }>;
export function routedEmbedding(
  opts: { input: string[]; model?: string; spend?: SpendContext }
): Promise<{ model: string; embedding: number[][] }>;
export async function routedEmbedding(
  opts: RoutedEmbeddingOptions
): Promise<RoutedEmbeddingResult> {
  const normalizedInput = Array.isArray(opts.input)
    ? opts.input.map(normalizeEmbeddingText)
    : normalizeEmbeddingText(opts.input);

  const client = getOpenAIClientOrThrow();
  await requireAiLimit(opts.spend);
  const response = await client.embeddings.create({
    model: opts.model ?? EMBEDDING_MODEL,
    input: normalizedInput,
  });
  const characters = Array.isArray(normalizedInput) ? normalizedInput.join("").length : normalizedInput.length;
  const inputTokens = response.usage?.total_tokens ?? Math.ceil(characters / 3), model = opts.model ?? EMBEDDING_MODEL;
  await recordDirectCall({ ...opts.spend, route: "lib/ai/embedding", requestType: "embedding", provider: "openai", model, inputTokens, outputTokens: 0, costUsd: estimateModelCostUsd(model, inputTokens, 0) });

  if (Array.isArray(normalizedInput)) {
    const embedding = response.data.map((item) => item.embedding);
    if (
      embedding.length !== normalizedInput.length ||
      embedding.some((vector) => !Array.isArray(vector))
    ) {
      throw new Error("Embedding model returned no vectors");
    }

    return {
      model: opts.model ?? EMBEDDING_MODEL,
      embedding,
    };
  }

  const embedding = response.data[0]?.embedding;
  if (!Array.isArray(embedding)) {
    throw new Error("Embedding model returned no vector");
  }

  return {
    model: opts.model ?? EMBEDDING_MODEL,
    embedding,
  };
}

export async function routedCompletion(opts: RouterOptions): Promise<RouterResult> {
  if (opts.provider && opts.aiUsage) opts.aiUsage = { ...opts.aiUsage, provider: opts.provider };
  if (opts.aiUsage?.feature === "curriculum" && !opts.aiUsage.generationCorrelationId) {
    opts.aiUsage = { ...opts.aiUsage, generationCorrelationId: randomUUID() };
  }
  const lastUserMsg =
    [...opts.messages].reverse().find((message) => message.role === "user")?.content ?? "";
  const classification = opts.forceSmartTier
    ? { tier: "smart" as Tier, reason: "forced" }
    : classifyMessage(lastUserMsg);

  const callKey = `ai-call:${randomUUID()}`;
  const maxTokens = opts.maxTokens ?? 512;
  const timeoutMs = completionTimeoutMs(opts.aiUsage);
  if (opts.aiUsage) {
    const budget = await checkBudget(opts.aiUsage.feature, opts.aiUsage.schoolId ?? null);
    if (!budget.allowed) {
      const budgetLog = logAIInteraction(
        buildTelemetryInput(
          opts.aiUsage,
          {
            inputTokens: 0,
            outputTokens: 0,
            estimatedCostUSD: 0,
            model: "budget_guard",
            tier: classification.tier,
          },
          true,
          callKey
        )
      );
      if (provenanceWritersEnabled()) {
        await budgetLog;
      } else {
        budgetLog.catch((e) =>
          console.warn("Log skipped:", e instanceof Error ? e.message : String(e)),
        );
      }

      return {
        content:
          opts.aiUsage.budgetFallbackContent ??
          JSON.stringify({ hadFallback: true, fallbackReason: budget.fallbackReason }),
        tier: classification.tier,
        model: "budget_guard",
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUSD: 0,
        budgetBlocked: true,
        generationCorrelationId: opts.aiUsage.generationCorrelationId ?? undefined,
        callKey,
      };
    }
  }

  const requestedProvider = opts.aiUsage?.provider?.trim().toLowerCase();
  const pinned = opts.provider;
  const candidates = pinned ? [] : modelsToTry(new Date().toISOString().slice(0, 10), requestedProvider, opts.modelOverride);
  // All attempts share one deadline, so trying another model never makes a student wait longer than one slow call did.
  const deadline = Date.now() + timeoutMs;
  let response: RouterResult | null = null;
  if (pinned) try { response = await askPinned({ ...opts, provider: pinned }); } catch (error) {
    if (opts.aiUsage) await recordPinnedFailure(opts.aiUsage, pinned, opts.messages, maxTokens, classification.tier, error);
    throw error;
  }
  const attempts: Attempt[] = [];
  for (const name of candidates) {
    const remaining = deadline - Date.now();
    if (remaining < Math.min(MIN_ATTEMPT_MS, timeoutMs)) break;
    // Each model has its own breaker: a retired model must not block a working one from the same provider.
    const cap = maxCost(name, opts.messages, maxTokens);
    let received: ProviderReply | null = null;
    const verified = await breakerFor(name).call(async () => {
      try {
        received = await callModel(name, opts.messages, maxTokens, remaining, opts.responseFormat);
      } catch (error) {
        const code = failureCode(error);
        attempts.push({ model: name, code, ...(mayBeBilled(code) ? { maxCostUSD: cap } : {}) });
        console.warn(`[routedCompletion] ${name} failed: ${code}`);
        throw error;
      }
      // Thrown so that the breaker counts it: if a model keeps drifting, later requests go to the next one.
      if (!isServedModel(name, received.servedModel) || !isCount(received.inputTokens) || !isCount(received.outputTokens)) throw new Error("reply_unverified");
      return true;
    }, false);
    const reply = received as ProviderReply | null;
    if (!reply) continue;
    // Any reply was billed, so this request is never sent again, whatever the reply is worth.
    const { inputTokens, outputTokens } = reply, priced = isServedModel(name, reply.servedModel) ? name : "unregistered"; // unknown models get the highest rate
    const counted = isCount(inputTokens) && isCount(outputTokens);
    if (!verified) { attempts.push({ model: name, code: isServedModel(name, reply.servedModel) ? "usage_missing" : "served_model_mismatch", maxCostUSD: maxCost(priced, opts.messages, maxTokens) }); console.warn(`[routedCompletion] ${name} reply not verified`); }
    const stopIssue = verified ? reply.stopIssue : "unverified";
    response = {
      content: reply.content,
      ...(stopIssue ? { stopIssue } : {}),
      tier: classification.tier,
      model: name,
      inputTokens: counted ? inputTokens : 0,
      outputTokens: counted ? outputTokens : 0,
      estimatedCostUSD: verified && counted ? estimateModelCostUsd(name, inputTokens, outputTokens) : 0,
    };
    break;
  }
  response ??= {
    content: AI_UNAVAILABLE_MESSAGE,
    stopIssue: "unavailable",
    tier: classification.tier,
    model: "__openai_cb_fallback__",
    inputTokens: 0,
    outputTokens: 0,
    estimatedCostUSD: 0,
  };
  // The daily and monthly caps sum this figure, so attempts that may have been billed count in it, once, at their maximum.
  response.estimatedCostUSD += attempts.reduce((sum, attempt) => sum + (attempt.maxCostUSD ?? 0), 0);
  const providerFallbackUsed = !pinned && response.model !== (opts.modelOverride ?? candidates[0]);

  if (response.stopIssue) {
    if (opts.responseFormat === "json") response = { ...response, content: "" };
    else if (response.stopIssue !== "truncated") response = { ...response, content: AI_UNAVAILABLE_MESSAGE };
  }

  if (opts.aiUsage) {
    const interactionLog = logAIInteraction(
      buildTelemetryInput(opts.aiUsage, response, providerFallbackUsed, callKey, attempts)
    );
    // An uncertain cost is written down before the caller continues, so the next budget check sees it.
    if (attempts.length || (opts.aiUsage.feature === "curriculum" && provenanceWritersEnabled())) {
      await interactionLog;
    } else {
      interactionLog.catch((e) =>
        console.warn("Log skipped:", e instanceof Error ? e.message : String(e)),
      );
    }
  }

  return {
    ...response,
    generationCorrelationId: opts.aiUsage?.generationCorrelationId ?? undefined,
    callKey,
  };
}
