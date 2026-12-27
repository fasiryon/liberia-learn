import { routedCompletion } from "@/lib/ai/routedCompletion";
import { getSystemPrompt } from "@/lib/ai/promptRegistry";
import { getAgent } from "@/lib/agents/registry";
import { toolsForAgent } from "@/lib/agents/toolRegistry";
import { resolveAgentEnabled } from "@/lib/agents/control";
import { persistInvocation } from "@/lib/agents/invocationLog";
import { recordSpend } from "@/lib/agents/costAccounting";
import { roundUSD } from "@/lib/agents/money";
import { checkCostCaps } from "@/lib/agents/costEnforcement";
import { moderateText, type ModerationResult } from "@/lib/agents/moderation";
import {
  detectLanguage,
  translateToEnglish,
  translateFromEnglish,
} from "@/lib/agents/translation";
import { enqueueEscalation } from "@/lib/agents/escalation";
import { labelsFor, type AgentPerson } from "@/lib/agents/people";
import type {
  AgentDefinition,
  AgentRole,
  InvocationStatus,
  ToolCallRecord,
  ToolDefinition,
  TriggeredBy,
} from "@/lib/agents/types";

export interface RunContext {
  userId?: string | null;
  userRole?: AgentRole | null;
  schoolId?: string | null;
  traceId?: string | null;
  triggeredBy?: TriggeredBy;
  goalId?: string | null;
  /** See ToolContext.grantedStudentIds. */
  grantedStudentIds?: string[] | null;
  /** The people the input is about. The AI provider sees a label for each, never the name, id, code or email. */
  people?: AgentPerson[];
  /** Max LLM turns before a safety stop. Default 20. */
  maxDepth?: number;
  /** Wall-clock budget for the whole invocation. Default 60s. */
  timeoutMs?: number;
  /** Injectable clock (ms) for deterministic timeout tests. */
  now?: () => number;
}

export interface RunResult {
  status: InvocationStatus;
  response: string | null;
  invocationId: string | null;
  toolCalls: ToolCallRecord[];
  llmCostUSD: number;
  llmTokensIn: number;
  llmTokensOut: number;
  toolCostUnits: number;
  error?: string;
}

const DEFAULT_MAX_DEPTH = 20;
const DEFAULT_TIMEOUT_MS = 60_000;
const STAFF_NOT_CHECKED = "The AI limit was reached, so this could not be checked and is not shown. Nothing unsafe was found. Please try again later.";
const STAFF_CHECK_FAILED = "The safety check did not work just now, so this could not be checked and is not shown. Nothing unsafe was found. Please try again in a few minutes.";
const STAFF_NOT_CLEARED = "The safety check did not clear this, so it is not shown. Please ask in another way, or try again.";
const CHECK_FAILED = "The safety check failed, so the text was not checked. This is not a safety finding.";
const CHECK_NOT_RUN = "AI limit reached, so the safety check did not run. This is not a safety finding.";
const PUBLIC_MODERATION_FALLBACK = "I cannot provide a response right now. Please ask your teacher or school staff for help.";

function stripFences(raw: string): string {
  return raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
}

type ParsedTurn =
  | { kind: "tool"; tool: string; args: unknown }
  | { kind: "final"; response: string }
  | { kind: "unparseable" };

function parseTurn(content: string): ParsedTurn {
  let obj: unknown;
  try {
    obj = JSON.parse(stripFences(content));
  } catch {
    return { kind: "unparseable" };
  }
  if (!obj || typeof obj !== "object") return { kind: "unparseable" };
  const rec = obj as Record<string, unknown>;
  if (rec.action === "final") {
    return { kind: "final", response: String(rec.response ?? "") };
  }
  if (rec.action === "tool" && typeof rec.tool === "string") {
    return { kind: "tool", tool: rec.tool, args: rec.args ?? {} };
  }
  return { kind: "unparseable" };
}

function toolDescriptions(tools: ToolDefinition[]): string {
  if (tools.length === 0) return "No tools are available.";
  return tools.map((t) => `- ${t.name} (${t.domain}): ${t.description}`).join("\n");
}

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

interface LoopOutcome {
  status: InvocationStatus;
  response: string | null;
  toolCalls: ToolCallRecord[];
  llmCostUSD: number;
  llmTokensIn: number;
  llmTokensOut: number;
  toolCostUnits: number;
  error?: string;
}

/**
 * The core LLM ⇄ tool loop. Runs to a final answer or a stop condition.
 * `spentSoFar` lets a caller (e.g. an output-moderation regeneration) enforce
 * the per-invocation cost cap across multiple loop runs.
 */
async function runLoop(
  agent: AgentDefinition,
  messages: ChatMessage[],
  opts: {
    maxDepth: number;
    timeoutMs: number;
    clock: () => number;
    startedAt: number;
    spentSoFar: number;
    ctx: RunContext;
    labels: ReturnType<typeof labelsFor>;
  }
): Promise<LoopOutcome> {
  const tools = toolsForAgent(agent);
  const toolByName = new Map(tools.map((t) => [t.name, t]));

  const toolCalls: ToolCallRecord[] = [];
  let llmCostUSD = 0;
  let llmTokensIn = 0;
  let llmTokensOut = 0;
  let toolCostUnits = 0;
  let repairsUsed = 0;

  let status: InvocationStatus = "FAILURE";
  let response: string | null = null;
  let error: string | undefined = "unterminated";

  for (let depth = 0; depth < opts.maxDepth; depth++) {
    if (opts.clock() - opts.startedAt > opts.timeoutMs) {
      status = "TIMEOUT";
      error = "timeout";
      break;
    }

    const completion = await routedCompletion({
      messages,
      maxTokens: agent.maxTokens,
      responseFormat: "json",
      modelOverride: agent.llmModel,
      aiUsage: {
        route: `agent/${agent.name}`,
        // Teaching and other agent content calls use the routed AI curriculum
        // budget. Agent-specific daily/per-invocation caps are enforced
        // separately by checkCostCaps() above.
        feature: "curriculum",
        userId: opts.ctx.userId ?? null,
        schoolId: opts.ctx.schoolId ?? null,
        requestType: `agent_${agent.name}`,
      },
    });

    llmCostUSD = roundUSD(llmCostUSD + (completion.estimatedCostUSD ?? 0));
    llmTokensIn += completion.inputTokens ?? 0;
    llmTokensOut += completion.outputTokens ?? 0;

    if (opts.spentSoFar + llmCostUSD > agent.costLimits.perInvocationUSD) {
      status = "COST_CAPPED";
      error = "cost_capped";
      break;
    }

    messages.push({ role: "assistant", content: completion.content });
    const turn = parseTurn(completion.content);

    if (turn.kind === "unparseable") {
      if (repairsUsed < 1) {
        repairsUsed++;
        messages.push({
          role: "user",
          content: "Your last message was not valid JSON. Reply with ONLY the JSON object.",
        });
        continue;
      }
      status = "FAILURE";
      error = "invalid_json";
      break;
    }

    if (turn.kind === "final") {
      status = "SUCCESS";
      response = turn.response;
      error = undefined;
      break;
    }

    turn.args = opts.labels.restoreArgs(turn.args) as typeof turn.args;
    const tool = toolByName.get(turn.tool);
    if (!tool) {
      toolCalls.push({ tool: turn.tool, args: turn.args, error: "tool_not_allowed", costUnits: 0, ok: false });
      messages.push({
        role: "user",
        content: `Tool "${turn.tool}" is not available. Choose an allowed tool or answer.`,
      });
      continue;
    }

    const parsed = tool.inputSchema.safeParse(turn.args);
    if (!parsed.success) {
      toolCalls.push({
        tool: tool.name,
        args: turn.args,
        error: `invalid_args: ${parsed.error.message}`,
        costUnits: 0,
        ok: false,
      });
      messages.push({
        role: "user",
        content: `Arguments for "${tool.name}" were invalid. Fix them and try again, or answer.`,
      });
      continue;
    }

    try {
      const out = await tool.handler(parsed.data, {
        userId: opts.ctx.userId ?? null,
        userRole: opts.ctx.userRole ?? null,
        schoolId: opts.ctx.schoolId ?? null,
        traceId: opts.ctx.traceId ?? null,
        agentName: agent.name,
        grantedStudentIds: opts.ctx.grantedStudentIds ?? null,
      });
      toolCostUnits += tool.estimatedCostUnits;
      toolCalls.push({ tool: tool.name, args: parsed.data, result: out, costUnits: tool.estimatedCostUnits, ok: true });
      opts.labels.add(tool.people?.(out) ?? []);
      messages.push({ role: "user", content: `Tool "${tool.name}" returned: ${JSON.stringify(opts.labels.hide(out))}` });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      toolCalls.push({ tool: tool.name, args: parsed.data, error: message, costUnits: 0, ok: false });
      messages.push({ role: "user", content: `Tool "${tool.name}" failed: ${opts.labels.hide(message)}. Try again or answer.` });
    }
  }

  if (status === "FAILURE" && error === "unterminated") {
    error = "max_tool_depth";
  }

  return { status, response, toolCalls, llmCostUSD, llmTokensIn, llmTokensOut, toolCostUnits, error };
}

export async function runAgent(
  agentName: string,
  userInput: string,
  ctx: RunContext = {}
): Promise<RunResult> {
  const agent = getAgent(agentName); // throws "Agent not found" for unknown
  // System/webhook caller roles do not identify the human output audience.
  const audience = agent.audience ?? (agent.rolesAllowed.includes("student") ? "minor" : agent.rolesAllowed.includes("guardian") ? "guardian" : "general");
  const publicAudience = audience !== "general";
  const moderateAgentText = (text: string, kind: "input" | "output") =>
    moderateText(text, kind, { ...(publicAudience ? { audience } : {}), schoolId: ctx.schoolId ?? null });
  // Only text that was checked and found SAFE is released, for staff too.
  const blocksRelease = ({ verdict }: ModerationResult) => verdict !== "SAFE";
  const notCheckedReason = ({ limitReached, notChecked }: ModerationResult) => (limitReached ? CHECK_NOT_RUN : notChecked ? CHECK_FAILED : null);
  const staffNotice = (reason: string | null) => (reason === CHECK_NOT_RUN ? STAFF_NOT_CHECKED : reason === CHECK_FAILED ? STAFF_CHECK_FAILED : STAFF_NOT_CLEARED);
  const triggeredBy: TriggeredBy = ctx.triggeredBy ?? "USER";
  const clock = ctx.now ?? Date.now;
  const startedAt = clock();

  const base = {
    agentName: agent.name,
    agentVersion: agent.version,
    goalId: ctx.goalId ?? null,
    userId: ctx.userId ?? null,
    triggeredBy,
    input: { userInput },
    schoolId: ctx.schoolId ?? null,
    traceId: ctx.traceId ?? null,
  };

  const earlyReturn = async (
    status: InvocationStatus,
    errorMessage: string,
    escalationReason?: string
  ): Promise<RunResult> => {
    const { id } = await persistInvocation({
      ...base,
      output: null,
      toolCalls: [],
      llmTokensIn: 0,
      llmTokensOut: 0,
      llmCostUSD: 0,
      toolCostUnits: 0,
      latencyMs: clock() - startedAt,
      status,
      errorMessage,
      escalationReason: escalationReason ?? null,
    });
    return {
      status,
      response: null,
      invocationId: id,
      toolCalls: [],
      llmCostUSD: 0,
      llmTokensIn: 0,
      llmTokensOut: 0,
      toolCostUnits: 0,
      error: errorMessage,
    };
  };

  // 1. Absolute environment stop, then database override / environment default.
  if (!(await resolveAgentEnabled(agent.name, agent.featureFlag))) {
    return earlyReturn("FEATURE_DISABLED", "feature_disabled");
  }

  // 2. Role gate (defense-in-depth over the route's own authz).
  if (!ctx.userRole || !agent.rolesAllowed.includes(ctx.userRole)) {
    throw Object.assign(new Error(`Role not permitted for agent ${agent.name}`), {
      status: 403,
      code: "role_not_allowed",
    });
  }

  // 3. Cost enforcement (per-user/day + per-day total) BEFORE any spend.
  const caps = await checkCostCaps({
    agentName: agent.name,
    userId: ctx.userId ?? null,
    costLimits: agent.costLimits,
  });
  if (!caps.allowed) {
    return earlyReturn("COST_CAPPED", caps.reason ?? "cost_capped");
  }

  // 4. Input moderation. From here on the provider sees labels for the people in ctx.people.
  const labels = labelsFor(ctx.people ?? []);
  const labelledInput = labels.hideTyped(userInput);
  const inputVerdict = await moderateAgentText(labelledInput, "input");
  if (blocksRelease(inputVerdict)) {
    const blocked = await earlyReturn(
      "FAILURE",
      "input_moderation_blocked",
      notCheckedReason(inputVerdict) ?? inputVerdict.reason ?? "input_unsafe"
    );
    if (publicAudience) return { ...blocked, response: PUBLIC_MODERATION_FALLBACK };
    return { ...blocked, response: staffNotice(notCheckedReason(inputVerdict)) };
  }

  // 5. Translation in — run the agent in English regardless of caller language.
  const userLang = await detectLanguage(labelledInput, ctx.schoolId);
  const agentInput =
    userLang === "en" ? labelledInput : await translateToEnglish(labelledInput, userLang, ctx.schoolId);

  const systemPrompt = [
    getSystemPrompt(agent.systemPromptKey),
    "",
    "You have these tools:",
    toolDescriptions(toolsForAgent(agent)),
    "",
    "Reply with ONLY a JSON object, one of:",
    '- to call a tool: {"action":"tool","tool":"<name>","args":{...}}',
    '- to answer: {"action":"final","response":"<text>"}',
  ].join("\n");

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: agentInput },
  ];

  const maxDepth = ctx.maxDepth ?? DEFAULT_MAX_DEPTH;
  const timeoutMs = ctx.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // 6. Core loop.
  const loop1 = await runLoop(agent, messages, {
    maxDepth,
    timeoutMs,
    clock,
    startedAt,
    spentSoFar: 0,
    ctx,
    labels,
  });

  let status = loop1.status;
  let response = loop1.response;
  let error = loop1.error;
  const toolCalls = [...loop1.toolCalls];
  let llmCostUSD = loop1.llmCostUSD;
  let llmTokensIn = loop1.llmTokensIn;
  let llmTokensOut = loop1.llmTokensOut;
  let toolCostUnits = loop1.toolCostUnits;
  let escalationReason: string | null = null;

  // 7. Output moderation with a single regeneration, then escalation.
  if (status === "SUCCESS" && response !== null) {
    const out1 = await moderateAgentText(response, "output");
    const notChecked = notCheckedReason(out1);
    if (notChecked) {
      // Another try cannot help when the check itself did not run.
      status = "ESCALATED";
      response = null;
      error = "output_moderation_not_run";
      escalationReason = notChecked;
    } else if (blocksRelease(out1)) {
      messages.push({
        role: "user",
        content:
          "Your previous response was flagged as inappropriate for a K-12 audience. Provide a safe, age-appropriate response.",
      });
      const loop2 = await runLoop(agent, messages, {
        maxDepth,
        timeoutMs,
        clock,
        startedAt,
        spentSoFar: llmCostUSD,
        ctx,
        labels,
      });
      llmCostUSD = roundUSD(llmCostUSD + loop2.llmCostUSD);
      llmTokensIn += loop2.llmTokensIn;
      llmTokensOut += loop2.llmTokensOut;
      toolCostUnits += loop2.toolCostUnits;
      toolCalls.push(...loop2.toolCalls);

      if (loop2.status === "SUCCESS" && loop2.response !== null) {
        const out2 = await moderateAgentText(loop2.response, "output");
        if (blocksRelease(out2)) {
          status = "ESCALATED";
          response = null;
          error = "output_moderation_unsafe";
          // The first answer was not cleared, so this stays a finding for staff to look at, whatever stopped the second check.
          escalationReason = "output_moderation_unsafe";
        } else {
          status = "SUCCESS";
          response = loop2.response;
          error = undefined;
        }
      } else {
        status = loop2.status;
        response = loop2.response;
        error = loop2.error;
      }
    }
  }

  // 8. Translation out.
  if (status === "SUCCESS" && response !== null && userLang !== "en") {
    const checkedEnglish = response;
    response = await translateFromEnglish(checkedEnglish, userLang, ctx.schoolId);
    const translatedVerdict = await moderateAgentText(response, "output");
    if (blocksRelease(translatedVerdict)) {
      if (publicAudience) {
        status = "ESCALATED";
        response = null;
        error = "output_moderation_translation_blocked";
        escalationReason = notCheckedReason(translatedVerdict) ?? error;
      } else {
        // Staff get the English text, which passed its own check above.
        response = checkedEnglish;
      }
    }
  }
  if (publicAudience && status === "ESCALATED" && response === null && error?.startsWith("output_moderation")) {
    response = PUBLIC_MODERATION_FALLBACK;
  } else if (status === "ESCALATED") {
    response = staffNotice(escalationReason);
  }

  // 9. The last step that uses the provider is done: names go back in.
  if (response !== null) response = labels.restore(response);

  const latencyMs = clock() - startedAt;
  const { id } = await persistInvocation({
    ...base,
    output: response !== null ? { response } : null,
    toolCalls,
    llmTokensIn,
    llmTokensOut,
    llmCostUSD,
    toolCostUnits,
    latencyMs,
    status,
    errorMessage: error ?? null,
    escalationReason,
  });

  if (status === "ESCALATED") {
    await enqueueEscalation({
      agentName: agent.name,
      invocationId: id,
      goalId: ctx.goalId ?? null,
      userId: ctx.userId ?? null,
      reason: escalationReason ?? "output_moderation_unsafe",
      priority: escalationReason === CHECK_NOT_RUN || escalationReason === CHECK_FAILED ? "MEDIUM" : "HIGH",
      traceId: ctx.traceId ?? null,
      schoolId: ctx.schoolId ?? null,
    });
  }

  await recordSpend({ agentName: agent.name, llmCostUSD, toolCostUnits });

  return {
    status,
    response,
    invocationId: id,
    toolCalls,
    llmCostUSD,
    llmTokensIn,
    llmTokensOut,
    toolCostUnits,
    error,
  };
}
