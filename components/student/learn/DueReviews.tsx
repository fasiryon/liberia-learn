import type { DueReviewCard } from "@/lib/retention/learnerSurface";

/** D-RET due reviews on /learn/day (server component, display only). Renders nothing when there is nothing due. */
export function DueReviews({ cards }: { cards: readonly DueReviewCard[] }) {
  if (cards.length === 0) return null;
  return <section className="ll7-day-reviews" aria-labelledby="due-reviews-heading" data-due-reviews="">
    <h2 id="due-reviews-heading">Reviews for today</h2>
    <ul>
      {cards.map((card) => <li key={card.id} data-review-item={card.id} data-review-late={card.late ? "" : undefined} data-review-optional={card.optional ? "" : undefined}>
        <a href={card.href}><strong>{card.title}</strong></a>
        <p>{card.note}</p>
      </li>)}
    </ul>
  </section>;
}
