// Smooth paths for vessels and rivers, worked out once when a lab is defined.
import { distance, lerp, lerpVec3, type Vec3 } from "./math";

/** Four short pieces between each pair of points, along a centripetal curve that passes through every point without loops. */
export function curveThrough(points: readonly Vec3[]): Vec3[] {
  if (points.length < 3) return [...points];
  const ends = [lerpVec3(points[1], points[0], 2), ...points, lerpVec3(points[points.length - 2], points[points.length - 1], 2)];
  return points.slice(1).flatMap((_, index) => {
    const p = ends.slice(index, index + 4) as Vec3[], knots = [0];
    for (let k = 1; k < 4; k += 1) knots.push(knots[k - 1] + Math.max(1e-4, Math.sqrt(distance(p[k - 1], p[k]))));
    return [1, 2, 3, 4].map((step) => {
      const at = lerp(knots[1], knots[2], step / 4), along = (from: Vec3, to: Vec3, i: number, j: number) => lerpVec3(from, to, (at - knots[i]) / (knots[j] - knots[i]));
      const a = along(p[0], p[1], 0, 1), b = along(p[1], p[2], 1, 2), c = along(p[2], p[3], 2, 3);
      return along(along(a, b, 0, 2), along(b, c, 1, 3), 1, 2);
    });
  }).reduce<Vec3[]>((path, point) => [...path, point], [points[0]]);
}
