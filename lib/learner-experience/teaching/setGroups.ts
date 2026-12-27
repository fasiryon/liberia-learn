/**
 * SET_GROUPS (teaching-blocks/1.4.0): the pure model behind the equal-groups manipulative (owner 2026-11-20, decision 5).
 * A learner deals counters from a pile into groups, sees whether the share is equal, takes some groups, writes the fraction
 * and the number of counters, and explains why. Rendering lives in components/experience/teaching/v4/SetGroupsBlock.tsx.
 *
 * TEACH: meaningful feedback after Check, including the numerator/denominator reversal (governed signal
 *   g4-fractions-numerator-denominator-reversal). Done only when the work is right.
 * INDEPENDENT: no feedback, no automatic total, and `done` depends only on the learner having responded, never on
 *   correctness: a Continue button that unlocked only for right answers would itself reveal the answer.
 * The block is formative (registry assessment: FORMATIVE_ONLY): it never scores, saves or sends evidence.
 */
export type SetGroupsBlock = Readonly<{
  type: "SET_GROUPS"; id: string; mode: "TEACH" | "INDEPENDENT";
  item: Readonly<{ one: string; many: string }>; total: number; groups: number; take: number;
  prompt: string; explainPrompt: string; caption: string;
  /** TEACH only: the expected number of counters in the taken groups (validated = take x total / groups). */
  formativeKey?: Readonly<{ count: number }>;
}>;

export type SetGroupsState = Readonly<{
  pile: number; counts: readonly number[]; taken: readonly boolean[];
  numerator: string; denominator: string; count: string; explanation: string; checked: boolean;
}>;

export type SetGroupsAction =
  | { kind: "DEAL_ONE"; group: number } | { kind: "RETURN_ONE"; group: number } | { kind: "DEAL_ROUND" } | { kind: "RESET" }
  | { kind: "TOGGLE_TAKE"; group: number } | { kind: "SET_FRACTION"; numerator: string; denominator: string }
  | { kind: "SET_COUNT"; value: string } | { kind: "SET_EXPLANATION"; text: string } | { kind: "CHECK" };

export const MIN_EXPLANATION_CHARS = 15;

export function initialSetGroups(block: SetGroupsBlock): SetGroupsState {
  return { pile: block.total, counts: Array(block.groups).fill(0), taken: Array(block.groups).fill(false), numerator: "", denominator: "", count: "", explanation: "", checked: false };
}

/** Every change clears a previous Check, so feedback always describes the current work. */
export function setGroupsReducer(state: SetGroupsState, action: SetGroupsAction, block: SetGroupsBlock): SetGroupsState {
  const inRange = (g: number) => Number.isInteger(g) && g >= 0 && g < block.groups;
  const counts = [...state.counts];
  switch (action.kind) {
    case "DEAL_ONE": if (!inRange(action.group) || state.pile === 0) return state; counts[action.group]++; return { ...state, pile: state.pile - 1, counts, checked: false };
    case "RETURN_ONE": if (!inRange(action.group) || counts[action.group] === 0) return state; counts[action.group]--; return { ...state, pile: state.pile + 1, counts, checked: false };
    case "DEAL_ROUND": { let pile = state.pile; for (let g = 0; g < block.groups && pile > 0; g++) { counts[g]++; pile--; } return { ...state, pile, counts, checked: false }; }
    case "RESET": return initialSetGroups(block);
    case "TOGGLE_TAKE": { if (!inRange(action.group)) return state; const taken = [...state.taken]; taken[action.group] = !taken[action.group]; return { ...state, taken, checked: false }; }
    case "SET_FRACTION": return { ...state, numerator: action.numerator, denominator: action.denominator, checked: false };
    case "SET_COUNT": return { ...state, count: action.value, checked: false };
    case "SET_EXPLANATION": return { ...state, explanation: action.text, checked: false };
    case "CHECK": return { ...state, checked: true };
  }
}

export type SetGroupsFeedback = Readonly<{ kind: "COUNTERS_LEFT" | "UNEQUAL_GROUPS" | "TAKE_COUNT_WRONG" | "FRACTION_REVERSED" | "FRACTION_WRONG" | "COUNT_WRONG"
  | "EXPLANATION_TOO_SHORT" | "INCOMPLETE" | "CORRECT"; message: string }>;
export type SetGroupsEvaluation = Readonly<{ share: "INCOMPLETE" | "UNEQUAL" | "EQUAL"; responded: boolean; done: boolean; feedback: readonly SetGroupsFeedback[] }>;

const int = (s: string) => (/^\s*\d+\s*$/.test(s) ? Number(s.trim()) : null);

export function evaluateSetGroups(state: SetGroupsState, block: SetGroupsBlock): SetGroupsEvaluation {
  const share = state.pile > 0 ? "INCOMPLETE" : state.counts.every((c) => c === state.counts[0]) ? "EQUAL" : "UNEQUAL";
  const takenCount = state.taken.filter(Boolean).length;
  const responded = state.pile === 0 && takenCount > 0 && int(state.numerator) !== null && int(state.denominator) !== null && int(state.count) !== null
    && state.explanation.trim().length >= MIN_EXPLANATION_CHARS;
  // INDEPENDENT: identical outcome for right and wrong work; nothing about correctness is computed or exposed.
  if (block.mode === "INDEPENDENT") return { share, responded, done: responded, feedback: [] };
  if (!state.checked) return { share, responded, done: false, feedback: [] };
  const { one, many } = block.item, per = block.total / block.groups, expected = block.formativeKey?.count ?? per * block.take;
  const f: SetGroupsFeedback[] = [];
  if (state.pile > 0) f.push({ kind: "COUNTERS_LEFT", message: `${state.pile} ${state.pile === 1 ? one : many} still in the pile. Share every ${one} before you take groups.` });
  else if (share === "UNEQUAL") f.push({ kind: "UNEQUAL_GROUPS", message: `The groups are not equal (${state.counts.join(", ")}). A fraction of a set needs equal groups: move ${many} until every group has the same number.` });
  if (state.pile === 0 && share === "EQUAL" && takenCount !== block.take)
    f.push({ kind: "TAKE_COUNT_WRONG", message: `You took ${takenCount} of the ${block.groups} groups. The bottom number, ${block.groups}, says how many equal groups; the top number, ${block.take}, says how many groups to take.` });
  const n = int(state.numerator), d = int(state.denominator);
  if (n !== null && d !== null) {
    if (n === block.groups && d === block.take && n !== d) f.push({ kind: "FRACTION_REVERSED", message: `You wrote ${n}/${d}: the numbers are swapped. The bottom number counts ALL the equal groups (${block.groups}); the top number counts the groups you took (${block.take}).` });
    else if (!(n === block.take && d === block.groups)) f.push({ kind: "FRACTION_WRONG", message: `Your fraction is ${n}/${d}. Count the equal groups for the bottom number and the groups you took for the top number.` });
  }
  const c = int(state.count);
  if (c !== null && c !== expected) f.push({ kind: "COUNT_WRONG", message: `Count the ${many} in the groups you took, one group at a time: each group has ${per}.` });
  if (state.explanation.trim().length < MIN_EXPLANATION_CHARS) f.push({ kind: "EXPLANATION_TOO_SHORT", message: "Explain in a full sentence: how many equal groups, how many you took, and how many that is." });
  if (f.length === 0 && !responded) f.push({ kind: "INCOMPLETE", message: "Finish every step: share, take groups, write the fraction and the number, and explain." });
  const done = f.length === 0 && responded;
  return { share, responded, done, feedback: done ? [{ kind: "CORRECT", message: `Yes. ${block.total} ${many} in ${block.groups} equal groups of ${per}; ${block.take} groups is ${block.take}/${block.groups} of the ${many}: ${expected} ${many}.` }] : f };
}
