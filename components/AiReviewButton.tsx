"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { markRefusalMessage } from "@/lib/gam/markMessages";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { AITrustBadge } from "@/components/ai/AITrustBadge";
import { AITrustDetails } from "@/components/ai/AITrustDetails";
import type { AITrustSignal } from "@/lib/ai/trust";

type Props = {
  submissionId: string;
  /** The hand-in time of the answers shown beside this button. */
  seenWork: string;
  alreadyReviewed: boolean;
};

const trustEnabled = process.env.NEXT_PUBLIC_ENABLE_AI_TRUST_INDICATORS === "true";

export function AiReviewButton({ submissionId, seenWork, alreadyReviewed }: Props) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [reviewed, setReviewed] = useState(alreadyReviewed);
  const [error, setError] = useState<string | null>(null);
  const [trustSignal, setTrustSignal] = useState<AITrustSignal | null>(null);

  if (reviewed && !trustSignal) {
    return (
      <span className="staff-tag">
        AI Reviewed
      </span>
    );
  }

  async function handleClick() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/homework/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ submissionId, seenWork }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(markRefusalMessage(data, "Failed to run AI review"));
      }
      const data = await res.json();
      setReviewed(true);
      if (data.trustSignal) setTrustSignal(data.trustSignal);
      router.refresh();
    } catch (err: any) {
      setError(err.message || "Review failed");
    } finally {
      setLoading(false);
    }
  }

  const showDetails =
    trustEnabled &&
    trustSignal &&
    (trustSignal.confidence === "low" || trustSignal.fallbackUsed);

  return (
    <div className="staff-form">
      {reviewed ? (
        <span className="staff-tag">
          AI Reviewed
        </span>
      ) : (
        <InteractiveButton onClick={handleClick} disabled={loading}>{loading ? "Reviewing..." : "AI Review"}</InteractiveButton>
      )}

      {trustEnabled && trustSignal && (
        <AITrustBadge
          confidenceScore={trustSignal.groundingScore}
          hadFallback={trustSignal.fallbackUsed}
          retrievalUsed={trustSignal.retrievalUsed}
          view="teacher"
        />
      )}

      {showDetails && (
        <AITrustDetails
          confidenceScore={trustSignal.groundingScore}
          hadFallback={trustSignal.fallbackUsed}
          retrievalUsed={trustSignal.retrievalUsed}
          model={trustSignal.model}
          provider={trustSignal.provider}
          generatedAt={trustSignal.generatedAt}
          explainability={trustSignal.explainability}
        />
      )}

      {error && (
        <div role="alert" className="home-unsent" data-problem><p>{error}</p></div>
      )}
    </div>
  );
}
