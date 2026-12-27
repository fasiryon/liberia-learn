// Phase 4A — quality gates for AI-generated illustrations.
// Two layers:
//   1. structuralGate  — cheap, always runs (valid, non-trivial image bytes).
//   2. visionQualityCheck — optional (MEDIA_VISION_QA=1). Uses a vision model to
//      reject rendered text, distorted anatomy, or a missing/wrong subject.
// Prompt-side negative guidance (see stylePrompts) is the first line of defense;
// the vision gate is a paid backstop, off by default to protect the budget.

import { recordDirectCall } from "@/lib/ai/directSpend";
import { chatStopIssue, estimateModelCostUsd, findModel, isCallable, isServedModel, openChatRoute, outputLimitFields } from "@/lib/ai/modelRegistry";

/** `skipped`: the check is switched off. `unchecked`: it is on but gave no verdict, so the image must not be used. */
export type QAResult = { ok: boolean; reason?: string; skipped?: boolean; unchecked?: boolean };
const unchecked = (why: string): QAResult => ({ ok: false, unchecked: true, reason: `image not checked: ${why}` });
/** This check speaks to OpenAI only, and needs a model that can see. */
const canCheck = (model: string) => findModel(model)?.provider === "openai" && findModel(model)?.vision === true;
const isCount = (value: unknown) => Number.isInteger(value) && (value as number) >= 0;

const MIN_IMAGE_BYTES = 2 * 1024; // 2KB — anything smaller is a broken render

export function structuralGate(bytes: Buffer | Uint8Array): QAResult {
  if (!bytes || bytes.length < MIN_IMAGE_BYTES) {
    return { ok: false, reason: `image too small (${bytes?.length ?? 0} bytes)` };
  }
  return { ok: true };
}

export function isVisionQAEnabled(): boolean {
  return process.env.MEDIA_VISION_QA === "1" && !!process.env.OPENAI_API_KEY;
}

/**
 * Vision QA via OpenAI. Returns { ok:false, reason } when the image contains
 * rendered text, distorted human anatomy, or does not depict the subject.
 * Returns { ok:true, skipped:true } only when the check is switched off. When it is on and gives no clear verdict
 * (error, timeout, cut-off or unreadable reply), the image is not accepted.
 */
export async function visionQualityCheck(input: {
  imageUrl: string;
  subjectFocus: string;
}): Promise<QAResult> {
  if (!isVisionQAEnabled()) return { ok: true, skipped: true };
  const today = new Date().toISOString().slice(0, 10), chosen = process.env.MEDIA_VISION_MODEL;
  // The next model is asked only when no reply came back. Any reply was billed, so a verdict or an unusable reply is final.
  let result = unchecked("no open model");
  for (const model of new Set([...(chosen && isCallable(chosen, today) && canCheck(chosen) ? [chosen] : []), ...openChatRoute(today, { vision: true }).filter(canCheck)])) {
    const { replied, ...answer } = await checkWith(model, input);
    result = answer;
    if (replied) break;
  }
  return result;
}

async function checkWith(model: string, input: { imageUrl: string; subjectFocus: string }): Promise<QAResult & { replied: boolean }> {
  let replied = false;
  const verdict = async (): Promise<QAResult> => {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      signal: AbortSignal.timeout(30_000),
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        ...outputLimitFields(model, 60),
        messages: [
          {
            role: "system",
            content:
              "You are a strict QA checker for educational illustrations. Respond with a compact JSON " +
              'object: {"text":bool,"anatomy":bool,"subject":bool}. ' +
              "text=true if the image contains rendered words/letters. " +
              "anatomy=true if it shows distorted human faces/hands/bodies. " +
              "subject=true if it clearly depicts the requested subject.",
          },
          {
            role: "user",
            content: [
              { type: "text", text: `Requested subject: ${input.subjectFocus}` },
              { type: "image_url", image_url: { url: input.imageUrl } },
            ],
          },
        ],
      }),
    });
    if (!res.ok) return unchecked(`HTTP ${res.status}`);
    replied = true;
    const data: any = await res.json().catch(() => null);
    // Paid, whatever the verdict. Without a count, the most that this small request can use is recorded.
    const inputTokens = isCount(data?.usage?.prompt_tokens) ? data.usage.prompt_tokens : 2000, outputTokens = isCount(data?.usage?.completion_tokens) ? data.usage.completion_tokens : 60;
    await recordDirectCall({ route: "lib/media", requestType: "image_check", provider: "openai", model, inputTokens, outputTokens, costUsd: estimateModelCostUsd(model, inputTokens, outputTokens) });
    if (!isServedModel(model, data?.model)) return unchecked("another model answered");
    if (!isCount(data?.usage?.prompt_tokens) || !isCount(data?.usage?.completion_tokens)) return unchecked("no valid usage");
    const stopIssue = chatStopIssue(data?.choices?.[0]);
    if (stopIssue) return unchecked(`reply ${stopIssue}`);
    const raw = data?.choices?.[0]?.message?.content ?? "";
    const match = raw.match(/\{[^}]*\}/);
    const seen = match ? JSON.parse(match[0]) : null;
    if (![seen?.text, seen?.anatomy, seen?.subject].every(value => typeof value === "boolean")) return unchecked("unreadable verdict");
    if (seen.text === true) return { ok: false, reason: "rendered text detected" };
    if (seen.anatomy === true) return { ok: false, reason: "distorted anatomy detected" };
    if (seen.subject === false) return { ok: false, reason: "subject missing or wrong" };
    return { ok: true };
  };
  const result = await verdict().catch((error: unknown) => unchecked(error instanceof Error ? error.name : "unknown error"));
  return { ...result, replied };
}
