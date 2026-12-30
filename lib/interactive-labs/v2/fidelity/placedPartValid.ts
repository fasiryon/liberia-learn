import type { Transform } from "../types";

const three = (vector: readonly number[] | undefined, low: number) => vector === undefined || (vector.length === 3 && [0, 1, 2].every((at) => Number.isFinite(vector[at]) && vector[at] >= low && vector[at] <= 1000));
/** RX-007: three numbers in every vector. A size is above zero, so no part is flattened or turned inside out. One rule, before release and on screen. */
export const placedPartValid = (part: Partial<Transform>): boolean => three(part.position, -1000) && three(part.rotation, -1000) && three(part.scale, Number.MIN_VALUE);
