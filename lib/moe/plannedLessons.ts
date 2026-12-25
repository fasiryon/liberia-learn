/**
 * Lessons to count when asking how many planned lessons were taught: those whose day has passed, and any
 * already taught. A lesson planned for today or later is not late. Liberia keeps UTC all year.
 */
export function dueOrTaught(now = new Date()) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return { OR: [{ scheduledDate: { lt: today } }, { isDelivered: true }] };
}
