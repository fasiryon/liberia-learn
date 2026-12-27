import { PINNED_MODELS, type PinnedProvider } from "@/lib/ai/pinnedCompletion";
import { digest } from "./blueprint";
import type { CheckOutcome } from "./admissionEvidence";
import type { FactoryArtifact } from "./types";

/**
 * FACTORY WORKED-EXAMPLE CORRECTNESS CHECKER (owner 2026-12-10: design + implement before the paid-run gate; S5-MATH covers
 * "every keyed item AND every worked example"). Deterministic, keyless, provider-free.
 *
 * Coverage: every WORKED_SOLUTION teaching block in ANY scene, plus every MODEL_WORKED_EXAMPLE scene (a worked-example scene
 * with no structured WORKED_SOLUTION block cannot be verified and is reported as such).
 *
 * Per example:
 *  1. STEP RELATIONS. Each step's `tex` and every inline `$...$` in its text is normalised (\frac, \times, \div, \cdot,
 *     \le/\ge/\neq, thousands separators, \text{unit}, %) and split into statements (\quad, commas, `;`, \text{and}). Every
 *     relation chain (=, <, >, <=, >=, !=) is evaluated in EXACT rational arithmetic (BigInt). A false relation (including a
 *     division by zero) is `worked_example_step_false`.
 *  2. PROBLEM BINDING: the PROBLEM CONTRACT + TERMINAL ANSWER below (1.2.0). The earlier value-membership heuristic
 *     (`worked_example_problem_unbound`) is retired: insufficient (Atlas) and it failed correct standard methods.
 *  3. FAIL CLOSED. An unparseable step, an example with no verified relation, a problem with no numerals, a problem whose
 *     contract cannot be derived, and an unstructured worked-example scene are all findings. There is NO rescue path:
 *     every finding FAILS S5 (1.2.0 removed caller-supplied attestations).
 *
 * Residual limits (for the Atlas review): pedagogical quality, units/dimensions (units are stripped, not checked), prose
 * claims outside math, and whether a correct method is the method the objective intends are NOT checked here; those remain
 * with the academic review panel and human academic review. Findings carry ids and counts only, never example text.
 */
export const WORKED_EXAMPLE_CHECKER = { id: "factory-worked-example-correctness", version: "1.4.2" } as const;
/**
 * The whole problem determines the expected result or ordered multiset.
 * Check every equation and every remaining sentence, including intermediate
 * steps. Only explicit grammatical forms can establish a claim. Unsupported
 * language is ineligible without being called mathematically false.
 * MISTAKE_ANALYSIS is excluded because its attempted solution is deliberately wrong.
 */
export type RelationResult = Readonly<{ status: "TRUE" | "FALSE" | "UNPARSEABLE" }>;
type Analysed = { status: "TRUE" | "FALSE" | "UNPARSEABLE"; values?: Q[]; rels?: string[] };

// ---------- exact rationals ----------
type Q = { n: bigint; d: bigint };
const gcd = (a: bigint, b: bigint): bigint => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a; };
const q = (n: bigint, d: bigint = 1n): Q => {
  if (d === 0n) throw new DivByZero();
  if (d < 0n) { n = -n; d = -d; }
  const g = gcd(n, d) || 1n; return { n: n / g, d: d / g };
};
class DivByZero extends Error {}
class ParseError extends Error {}
const add = (a: Q, b: Q) => q(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a: Q, b: Q) => q(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a: Q, b: Q) => q(a.n * b.n, a.d * b.d);
const div = (a: Q, b: Q) => { if (b.n === 0n) throw new DivByZero(); return q(a.n * b.d, a.d * b.n); };
const cmp = (a: Q, b: Q) => { const l = a.n * b.d, r = b.n * a.d; return l < r ? -1 : l > r ? 1 : 0; };
const key = (a: Q) => `${a.n}/${a.d}`;
const parseNumber = (s: string): Q => {
  const [i, f = ""] = s.split(".");
  return q(BigInt(i + f), 10n ** BigInt(f.length));
};

// ---------- normalisation ----------
const UNITS = new Set(["", "m", "cm", "mm", "km", "kg", "g", "mg", "l", "ml", "s", "min", "h", "hr", "lrd", "usd", "l$", "$"]);
const SEPARATOR_WORDS = new Set(["and", "or", "so", "then", "and so"]);

/** Replace \frac{A}{B} (and \dfrac/\tfrac) with ((A)/(B)), with brace matching for nesting. */
function replaceFracs(s: string): string {
  const re = /\\[dt]?frac\s*\{/;
  for (let guard = 0; guard < 200; guard += 1) {
    const m = re.exec(s); if (!m) return s;
    const group = (start: number): [string, number] => {
      if (s[start] !== "{") throw new ParseError();
      let depth = 0;
      for (let i = start; i < s.length; i += 1) {
        if (s[i] === "{") depth += 1; else if (s[i] === "}") { depth -= 1; if (depth === 0) return [s.slice(start + 1, i), i + 1]; }
      }
      throw new ParseError();
    };
    const [a, afterA] = group(m.index + m[0].length - 1);
    let j = afterA; while (s[j] === " ") j += 1;
    const [b, afterB] = group(j);
    s = `${s.slice(0, m.index)}((${a})/(${b}))${s.slice(afterB)}`;
  }
  throw new ParseError();
}

function normalise(tex: string): string {
  let s = tex.replace(/\$/g, " ");
  s = s.replace(/\\left|\\right|\\big|\\Big/g, "");
  s = s.replace(/\{,\}/g, "").replace(/(\d),(?=\d{3}(?!\d))/g, "$1");
  s = s.replace(/\\(?:text|mathrm|textrm|mbox)\s*\{([^{}]*)\}(\s*\^\s*\{?\s*[23]\s*\}?|[²³])?/g, (_all, inner: string) => {
    const word = inner.trim().toLowerCase();
    if (SEPARATOR_WORDS.has(word)) return ";";
    return UNITS.has(word) ? " " : " @ ";
  });
  s = s.replace(/(\d)\s*[xX]\s*(?=[\d(])/g, "$1*");
  s = replaceFracs(s);
  s = s.replace(/(?<![\d.^])(\d+(?:\.\d+)?)\s*(\(\([^()]*\)\/\([^()]*\)\))/g, "($1+$2)"); // mixed number
  s = s.replace(/\\qquad|\\quad|\\\\/g, ";").replace(/\\[,!;: ]/g, "");
  s = s.replace(/\\times|\\cdot|×|·|∙/g, "*").replace(/\\div|÷/g, "/").replace(/[−–]/g, "-");
  s = s.replace(/\\leq?(?![a-z])|≤/g, "<=").replace(/\\geq?(?![a-z])|≥/g, ">=").replace(/\\neq?(?![a-z])|≠/g, "!=")
    .replace(/\\lt(?![a-z])/g, "<").replace(/\\gt(?![a-z])/g, ">");
  s = s.replace(/\\%|%/g, "/100");
  s = s.replace(/\{/g, "(").replace(/\}/g, ")");
  return s.replace(/,/g, ";");
}

// ---------- tokenise + parse ----------
type Tok = { t: "num"; v: string } | { t: "op"; v: string } | { t: "rel"; v: string };
function tokenise(s: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i += 1; continue; }
    const num = /^\d+(?:\.\d+)?/.exec(s.slice(i));
    if (num) { if (out.at(-1)?.t === "num") throw new ParseError(); out.push({ t: "num", v: num[0] }); i += num[0].length; continue; }
    const rel = /^(<=|>=|!=|=|<|>)/.exec(s.slice(i));
    if (rel) { out.push({ t: "rel", v: rel[0] }); i += rel[0].length; continue; }
    if ("+-*/^()".includes(c)) { out.push({ t: "op", v: c }); i += 1; continue; }
    throw new ParseError();
  }
  return out;
}

/** Recursive-descent exact evaluation of one side; records literal, simple-fraction and group values for binding. */
function evalSide(toks: Tok[], seen: Set<string>): Q {
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => peek()?.t === "op" && peek()!.v === v;
  const expr = (): Q => {
    let v = term();
    while (isOp("+") || isOp("-")) { const o = toks[p++].v; const r = term(); v = o === "+" ? add(v, r) : sub(v, r); }
    return v;
  };
  const term = (): Q => {
    let [v, literal] = unary();
    for (;;) {
      if (isOp("*") || isOp("/")) {
        const o = toks[p++].v; const [r, rLiteral] = unary();
        if (o === "/" && literal && rLiteral) { const f = div(v, r); seen.add(key(f)); v = f; } else v = o === "*" ? mul(v, r) : div(v, r);
        literal = false;
      } else if (isOp("(") || (peek()?.t === "num" && toks[p - 1]?.t === "op" && toks[p - 1].v === ")")) {
        const [r] = unary(); v = mul(v, r); literal = false; // implicit multiplication: 2(3), (a)(b), (a)4
      } else return v;
    }
  };
  const power = (): [Q, boolean] => {
    const [base, literal] = primary();
    if (!isOp("^")) return [base, literal];
    p += 1;
    const [e] = unary();
    if (e.d !== 1n || e.n > 12n || e.n < -12n) throw new ParseError();
    let r = q(1n); for (let k = 0n; k < (e.n < 0n ? -e.n : e.n); k += 1n) r = mul(r, base);
    return [e.n < 0n ? div(q(1n), r) : r, false];
  };
  const unary = (): [Q, boolean] => {
    if (isOp("-")) { p += 1; const [v] = unary(); return [mul(q(-1n), v), false]; }
    if (isOp("+")) { p += 1; return unary(); }
    return power();
  };
  const primary = (): [Q, boolean] => {
    const t = toks[p++];
    if (!t) throw new ParseError();
    if (t.t === "num") { const v = parseNumber(t.v); seen.add(key(v)); return [v, true]; }
    if (t.t === "op" && t.v === "(") {
      const v = expr();
      if (!isOp(")")) throw new ParseError();
      p += 1; seen.add(key(v)); return [v, false];
    }
    throw new ParseError();
  };
  if (!toks.length) throw new ParseError();
  const v = expr();
  if (p !== toks.length) throw new ParseError();
  seen.add(key(v));
  return v;
}

function analyse(tex: string, seen: Set<string>, quantities?: Q[]): Analysed[] {
  let norm: string;
  try { norm = normalise(tex); } catch { return [{ status: "UNPARSEABLE" }]; }
  const results: Analysed[] = [];
  for (const statement of norm.split(";")) {
    if (!statement.trim()) continue;
    let toks: Tok[];
    try { toks = tokenise(statement); } catch { results.push({ status: "UNPARSEABLE" }); continue; }
    const sides: Tok[][] = [[]], rels: string[] = [];
    for (const t of toks) { if (t.t === "rel") { rels.push(t.v); sides.push([]); } else sides.at(-1)!.push(t); }
    try {
      const values = sides.map((side) => evalSide(side, seen));
      if (!rels.length) {
        quantities?.push(values[0]);
        continue;
      }
      const ok = rels.every((r, i) => {
        const c = cmp(values[i], values[i + 1]);
        return r === "=" ? c === 0 : r === "<" ? c < 0 : r === ">" ? c > 0 : r === "<=" ? c <= 0 : r === ">=" ? c >= 0 : c !== 0;
      });
      results.push(ok ? { status: "TRUE", values, rels } : { status: "FALSE" });
    } catch (e) {
      results.push({ status: e instanceof DivByZero ? "FALSE" : "UNPARSEABLE" });
    }
  }
  return results;
}

/** Evaluate every relation in a TeX string (exported for tests and the reviewer's own spot checks). */
export const evaluateRelations = (tex: string): RelationResult[] => analyse(tex, new Set()).map((r) => ({ status: r.status }));

// ---------- problem contract (1.3.0: exact whole-problem grammar) ----------
type Contract = { kind: "EVALUATE"; value: Q; operands: Q[] } | { kind: "COMPARE"; values: Q[]; direction: "ASC" | "DESC" | null }
  | { kind: "NOT_INTERPRETABLE" } | { kind: "NO_NUMERALS" };
const N = String.raw`-?(?:\d+_\d+/\d+|\d+(?:\.\d+)?(?:/\d+(?:\.\d+)?)?)`;
const LIST = String.raw`(${N}(?:(?:,| and|, and) ${N})+)`;
const TAIL = String.raw`( (?:counters|kola nuts|books|pencils|apples|mangoes))?`;
const parseN = (t: string): Q => {
  const neg = t.startsWith("-"), u = neg ? t.slice(1) : t;
  const m = /^(\d+)_(\d+)\/(\d+)$/.exec(u);
  const v = m ? add(parseNumber(m[1]), div(parseNumber(m[2]), parseNumber(m[3])))
    : u.includes("/") ? div(parseNumber(u.split("/")[0]), parseNumber(u.split("/")[1])) : parseNumber(u);
  return neg ? sub(q(0n), v) : v;
};
const listOf = (l: string) => l.split(/,? and |, /).map((x) => parseN(x.trim()));
function canonicalProblem(problem: string): string {
  let s = replaceFracs(problem.replace(/\$/g, " "));
  s = s.replace(/(?<![\d.])(\d+)\s*\(\((\d+)\)\/\((\d+)\)\)/g, "$1_$2/$3").replace(/\(\((\d+)\)\/\((\d+)\)\)/g, "$1/$2");
  s = s.replace(/\\times|\\cdot|·/g, "×").replace(/\\div/g, "÷").replace(/[−–]/g, "-").replace(/\\[,!;: ]/g, " ");
  s = s.replace(/\{,\}/g, "").replace(/(\d),(?=\d{3}(?!\d))/g, "$1");
  s = s.replace(/(\d)\s*\/\s*(\d)/g, "$1/$2").replace(/(^|[\s(])-\s+(?=\d)/g, "$1-");
  return s.toLowerCase().replace(/\s+/g, " ").trim().replace(/\s*[.?!]+$/, "").replace(/ ,/g, ",");
}
function problemContract(problem: string): Contract {
  const numerals = problemNumerals(problem);
  if (!numerals || numerals.length === 0) return { kind: "NO_NUMERALS" };
  let s: string;
  try { s = canonicalProblem(problem); } catch { return { kind: "NOT_INTERPRETABLE" }; }
  const full = (re: string) => new RegExp(`^${re}$`).exec(s);
  try {
    let m = full(String.raw`(?:(?:calculate|find|evaluate|compute|work out|simplify|what is|what's)(?: the value of)?:? )?([-\d(][\d\s.+\-×x÷*/()^_]*[\d)]|\d)`);
    if (m && !/[a-wyz]/.test(m[1])) {
      const toks = tokenise(normalise(m[1].replace(/(\d+)_(\d+)\/(\d+)/g, "($1+$2/$3)")));
      if (toks.some((t) => t.t === "rel")) return { kind: "NOT_INTERPRETABLE" };
      return { kind: "EVALUATE", value: evalSide(toks, new Set()), operands: toks.filter((t) => t.t === "num").map((t) => parseNumber(t.v)) };
    }
    if ((m = full(String.raw`(?:add|find the sum of|find the total of|what is the sum of) ${LIST}${TAIL}`))) {
      const v = listOf(m[1]); return { kind: "EVALUATE", value: v.reduce(add), operands: v };
    }
    if ((m = full(String.raw`subtract (${N}) from (${N})${TAIL}`))) {
      const [x, y] = [parseN(m[1]), parseN(m[2])]; return { kind: "EVALUATE", value: sub(y, x), operands: [x, y] };
    }
    if (((m = full(String.raw`multiply (${N}) by (${N})${TAIL}`)) || (m = full(String.raw`(?:find|what is) the product of (${N}) and (${N})${TAIL}`)))) {
      const [x, y] = [parseN(m[1]), parseN(m[2])]; return { kind: "EVALUATE", value: mul(x, y), operands: [x, y] };
    }
    if ((m = full(String.raw`divide (${N}) by (${N})${TAIL}`))) {
      const [x, y] = [parseN(m[1]), parseN(m[2])]; return { kind: "EVALUATE", value: div(x, y), operands: [x, y] };
    }
    if ((m = full(String.raw`(?:(?:find|what is|calculate|work out) )?(\d+/\d+) of (?:the |a )?(${N})${TAIL}`))) {
      const [f, w] = [parseN(m[1]), parseN(m[2])]; return { kind: "EVALUATE", value: mul(f, w), operands: [f, w] };
    }
    const ASC = String.raw`(?:in )?(?:ascending order|increasing order|order from (?:least|smallest) to (?:greatest|largest)|from (?:least|smallest) to (?:greatest|largest))`;
    const DESC = String.raw`(?:in )?(?:descending order|decreasing order|order from (?:greatest|largest) to (?:least|smallest)|from (?:greatest|largest) to (?:least|smallest))`;
    if ((m = full(String.raw`(?:order|arrange|write|put) ${LIST} (${ASC}|${DESC})`))) {
      return { kind: "COMPARE", values: listOf(m[1]), direction: new RegExp(`^${ASC}$`).test(m[2]) ? "ASC" : "DESC" };
    }
    if ((m = full(String.raw`compare (${N}) and (${N})`))) return { kind: "COMPARE", values: [parseN(m[1]), parseN(m[2])], direction: null };
  } catch { return { kind: "NOT_INTERPRETABLE" }; }
  return { kind: "NOT_INTERPRETABLE" };
}

function problemNumerals(problem: string): Q[] | null {
  let s: string;
  const out: Q[] = [];
  try {
    s = replaceFracs(problem.replace(/\$/g, " "))
      .replace(/(?<![\d.])(\d+)\s*\(\((\d+)\)\/\((\d+)\)\)/g, (_m, w: string, n: string, d: string) => { out.push(add(parseNumber(w), div(parseNumber(n), parseNumber(d)))); return " "; })
      .replace(/\(\((\d+)\)\/\((\d+)\)\)/g, "$1/$2");
  } catch { return null; }
  s = s.replace(/\{,\}/g, "").replace(/(\d),(?=\d{3}(?!\d))/g, "$1");
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)(?:\s*\/\s*(\d+(?:\.\d+)?))?/g)) {
    try { out.push(m[2] ? div(parseNumber(m[1]), parseNumber(m[2])) : parseNumber(m[1])); } catch { return null; }
  }
  return out;
}

// ---------- the check ----------
type Block = { type?: unknown; id?: unknown; problem?: unknown; steps?: unknown };
type Step = { text?: unknown; tex?: unknown };
export const workedExampleHash = (value: unknown) => digest("factory-worked-example/1.0.0", value);


/** Plain-text arithmetic runs that contain a relation, e.g. "3/6 + 2/6 = 5/12" or "7 x 8 = 56" (WE-2/WE-3). */
const MATH_RUN = /[\d(][\d\s.,+\-−–×xX÷*/()]*(?:[=<>≤≥≠][\d\s.,+\-−–×xX÷*/()]*)+[\d)]/g;

// ---------- final-prose binding (1.3.1: T1 probe of a68b9488) ----------
const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
  "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
/** Number words this checker does NOT bind: any of them in the final prose makes the claim UNVERIFIED (never silent). */
const UNREAD_NUMBER_WORD = /\b(hundred|thousand|million|billion|halves|half|thirds?|quarters?|fourths?|fifths?|sixths?|sevenths?|eighths?|ninths?|tenths?|hundredths?|dozens?|twice|double|triple|once)\b/;
function wordsToNumerals(t: string): string {
  return t.replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](one|two|three|four|five|six|seven|eight|nine))?\b|\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\b/g,
    (_m, tens?: string, unit?: string, small?: string) => String(small ? SMALL.indexOf(small) : TENS.indexOf(tens!) * 10 + (unit ? SMALL.indexOf(unit) : 0)));
}
// A numeral in prose: mixed number "1 1/2" first, then a/b, then signed decimal/integer.
const PN = String.raw`((?:(?<![\w.])-)?(?:\d+\s+\d+\s*/\s*\d+|\d+(?:\.\d+)?(?:\s*/\s*\d+(?:\.\d+)?)?))(?![\d/.]\d)`;
/** Verbal arithmetic forms: [regex, op]. Full-sentence match only; values are PN captures (a, b, c). */
const VERBAL: [RegExp, (a: Q, b: Q) => Q][] = [
  [new RegExp(`^(?:multiply\\s+)?${PN}\\s+(?:times|multiplied by|x)\\s+${PN}\\s+(?:to get|gives|makes|is|equals|=)\\s+${PN}$`), (a, b) => mul(a, b)],
  [new RegExp(`^multiply\\s+${PN}\\s+(?:by|and)\\s+${PN}\\s+(?:to get|to make|and get)\\s+${PN}$`), (a, b) => mul(a, b)],
  [new RegExp(`^(?:add\\s+)?${PN}\\s+(?:plus|and|added to|\\+)\\s+${PN}\\s+(?:to get|gives|make|makes|is|are|equals|=)\\s+${PN}$`), (a, b) => add(a, b)],
  [new RegExp(`^add\\s+${PN}\\s+(?:and|to)\\s+${PN}\\s+(?:to get|to make|and get)\\s+${PN}$`), (a, b) => add(a, b)],
  [new RegExp(`^${PN}\\s+(?:minus|take away|less)\\s+${PN}\\s+(?:is|leaves|gives|equals|=)\\s+${PN}$`), (a, b) => sub(a, b)],
  [new RegExp(`^subtract\\s+${PN}\\s+from\\s+${PN}\\s+(?:to get|to leave|and get)\\s+${PN}$`), (a, b) => sub(b, a)],
  [new RegExp(`^(?:divide\\s+)?${PN}\\s+(?:divided by|by)\\s+${PN}\\s+(?:to get|gives|is|equals|=)\\s+${PN}$`), (a, b) => div(a, b)],
  [new RegExp(`^divide\\s+${PN}\\s+by\\s+${PN}\\s+(?:to get|and get)\\s+${PN}$`), (a, b) => div(a, b)],
];
const proseValue = (t: string): Q => {
  const c = t.trim().replace(/\s*\/\s*/g, "/");
  const m = /^(-?)(\d+)\s+(\d+\/\d+)$/.exec(c);
  return m ? parseN(`${m[1]}${m[2]}_${m[3]}`) : parseN(c.replace(/\s+/g, ""));
};

// Accept a complete production or return an unverified finding. No search for a
// familiar substring inside an otherwise unsupported sentence.
const neutral = /^(?:[abs]|synthetic test step|split both factors|calculate every rectangle|regroup as algorithm rows|common denominator|compare|whole cake|subtract|count on|same size pieces|done|combine|regroup|check|so|note that|calculate|simplify|add|multiply|divide|use the result|finish|arrange)$/;
const whole = (pattern: string) => new RegExp("^" + pattern + "$");
const answer = whole("(?:the )?(?:answer|result) (?:is|equals|=) " + PN);
const excludedAnswer = whole("(?:the )?(?:answer|result) is " + PN + ", not " + PN);
const comparison = whole(PN + " (?:is|are) (?:the )?(greater|larger|bigger|more|smaller|less|fewer) than " + PN);
const relative = whole(PN + " is (?:the )?(greater|larger|bigger|smaller|less)(?: fraction| number)?");
const remaining = whole("[a-z]+ has " + PN + " of the cake left");
const tens = whole("add the tens of " + PN + " and " + PN + ", then the ones: " + PN);
const intermediate = whole("first " + PN + ", then " + PN);
const tensPart = whole("the tens part is " + PN);

function checkSentence(raw: string, contract: Contract, results: readonly string[], firstAddition?: string): string | null {
  const text = raw.trim().toLowerCase().replace(/[−–]/g, "-").replace(/\s+/g, " ");
  if (!text || neutral.test(text)) return null;
  if (text === "start with the larger number" && contract.kind === "EVALUATE" && contract.operands.length === 2) {
    const [a,b] = contract.operands;
    if (cmp(a,b) && firstAddition === key(cmp(a,b) > 0 ? a : b)) return null;
  }
  if (UNREAD_NUMBER_WORD.test(text)) return "number_word_unverified";
  const core = wordsToNumerals(text).replace(/^(?:check:|so|remember|note that|therefore|thus|then),? /, "");
  const unknown = "claim_unbound";
  try {
    const exclusion = excludedAnswer.exec(core);
    if (exclusion && contract.kind === "EVALUATE") {
      return cmp(proseValue(exclusion[1]), contract.value) || !cmp(proseValue(exclusion[2]), contract.value) ? "answer_mismatch" : null;
    }
    const claim = answer.exec(core) ?? remaining.exec(core);
    if (claim) {
      if (contract.kind !== "EVALUATE") return unknown;
      const value = proseValue(claim[1]);
      if (!cmp(value, contract.value)) return null;
      return "answer_mismatch";
    }
    const pair = comparison.exec(core);
    if (pair) {
      const expected = /^(greater|larger|bigger|more)$/.test(pair[2]) ? 1 : -1;
      return cmp(proseValue(pair[1]), proseValue(pair[3])) === expected ? null : "comparison_false";
    }
    const choice = relative.exec(core);
    if (choice && contract.kind === "COMPARE" && contract.values.length === 2) {
      const x = proseValue(choice[1]), [a,b] = contract.values;
      const other = !cmp(x,a) ? b : !cmp(x,b) ? a : null;
      if (!other) return unknown;
      return cmp(x, other) === (/^(greater|larger|bigger)$/.test(choice[2]) ? 1 : -1) ? null : "comparison_false";
    }
    for (const [pattern, operation] of VERBAL) {
      const m = pattern.exec(core);
      if (m) return cmp(operation(proseValue(m[1]), proseValue(m[2])), proseValue(m[3])) ? "relation_false" : null;
    }
    const parts = tens.exec(core);
    if (parts && contract.kind === "EVALUATE") {
      const operands = [proseValue(parts[1]), proseValue(parts[2])];
      if (contract.operands.length !== 2 || operands.some((v,i) =>
        v.d !== 1n || v.n < 0n || v.n >= 100n || cmp(v, contract.operands[i]))) return unknown;
      const sum = add(operands[0], operands[1]);
      return cmp(sum, proseValue(parts[3])) || cmp(sum, contract.value) ? "relation_false" : null;
    }
    const values = intermediate.exec(core);
    if (values && values.slice(1).every((v,i) => results[i] === key(proseValue(v)))) return null;
    const labelled = tensPart.exec(core);
    if (labelled && contract.kind === "EVALUATE" && contract.operands.length === 2) {
      const [a,b] = contract.operands;
      const v = proseValue(labelled[1]);
      if (!cmp(mul(a,b), contract.value) && results.includes(key(v)) && !cmp(v, mul(a, q((b.n / (10n * b.d)) * 10n)))) return null;
    }
    if (whole("the group has " + PN + " counters").test(core)) return "answer_ambiguous";
  } catch { return unknown; }
  return unknown;
}

function verifyBlock(exampleKey: string, b: { problem?: unknown; steps?: unknown }): { findings: string[]; relations: number } {
  const findings: string[] = [];
  const seen = new Set<string>();
  let verified = 0;
  const steps = Array.isArray(b.steps) ? (b.steps as Step[]) : [];
  const prose: {text: string; count: number}[] = [];
  const equations: string[] = [];
  const quantities: Q[] = [];
  let firstAddition: string | undefined;
  let terminal: Analysed | null = null;
  steps.forEach((step, i) => {
    const sources: string[] = [];
    if (typeof step.tex === "string") sources.push(step.tex);
    let rest = "";
    if (typeof step.text === "string") {
      for (const m of step.text.matchAll(/\$([^$]+)\$/g)) sources.push(m[1]);
      rest = step.text.replace(/\$[^$]+\$/g, " ");
      for (const m of rest.matchAll(MATH_RUN)) sources.push(m[0]);
      rest = rest.replace(MATH_RUN, " ");
    }
    if (!equations.length && sources.length && !firstAddition) {
      const addition = /^(\d+)\s*\+\s*\d+\s*=/.exec(sources[0].trim());
      if (addition) firstAddition = key(parseNumber(addition[1]));
    }
    const results = sources.flatMap((src) => analyse(src, seen, quantities));
    if (results.some((r) => r.status === "FALSE")) findings.push(`worked_example_step_false:${exampleKey}:s${i + 1}`);
    else if (results.some((r) => r.status === "UNPARSEABLE")) findings.push(`worked_example_step_unparseable:${exampleKey}:s${i + 1}`);
    verified += results.filter((r) => r.status === "TRUE").length;
    for (const r of results) if (r.status === "TRUE") {
      terminal = r;
      if (r.rels!.at(-1) === "=") equations.push(key(r.values!.at(-1)!));
    }
    prose.push({text:rest,count:equations.length});
  });
  // Problem numerals are legitimately bound: prose may name an operand of the stated problem (answer binding is separate).
  for (const n of (typeof b.problem === "string" ? problemNumerals(b.problem) : null) ?? []) seen.add(key(n));
  if (!verified) findings.push(`worked_example_no_verified_relation:${exampleKey}`);
  const numerals = typeof b.problem === "string" ? problemNumerals(b.problem) : null;
  const contract: Contract = typeof b.problem === "string" ? problemContract(b.problem) : { kind: "NO_NUMERALS" };
  // A free expression may be a restatement or decomposition. A different value
  // has no verified role and must never disappear behind a correct equation.
  for (const value of quantities) {
    if (contract.kind !== "EVALUATE" || cmp(value, contract.value))
      findings.push(`worked_example_quantity_unverified:${exampleKey}`);
  }
  for (const {text,count} of prose) {
    for (const sentence of text.split(/[;\n]|[.!?](?=\s|$)/)) {
      const reason = checkSentence(sentence, contract, equations.slice(0,count), firstAddition);
      // Unsupported problems already block the whole example. Keep any independently proven contradiction.
      if (reason && (contract.kind !== "NOT_INTERPRETABLE" || reason.endsWith("_false")))
        findings.push("worked_example_prose_" + reason + ":" + exampleKey);
      if (reason === "answer_mismatch" && ![...sentence.matchAll(new RegExp(PN, "g"))].some(m => {
        try { return seen.has(key(proseValue(m[1]))); } catch { return false; }
      }))
        findings.push("worked_example_prose_result_disagreement:" + exampleKey);
    }
  }
  const last = terminal as Analysed | null;
  if (contract.kind === "NOT_INTERPRETABLE") findings.push(`worked_example_problem_not_interpretable:${exampleKey}`);
  else if (contract.kind === "EVALUATE") {
    if (last && (last.rels!.at(-1) !== "=" || cmp(last.values!.at(-1)!, contract.value) !== 0)) findings.push(`worked_example_result_mismatch:${exampleKey}`);
  } else if (contract.kind === "COMPARE" && last) {
    // Direction is part of the contract: ASC needs a <,<= chain, DESC a >,>= chain, an unordered compare any one family;
    // at least one strict relation. Values: a MISSING problem value is INCORRECT (the request is not answered); an EXTRA
    // value outside the problem is UNVERIFIED (T1 P2-a: the chain may be true, but it answers a different set).
    const fam = last.rels!.every((r) => r === "<" || r === "<=") ? "ASC" : last.rels!.every((r) => r === ">" || r === ">=") ? "DESC" : null;
    const strict = last.rels!.some((r) => r === "<" || r === ">");
    const need = new Map<string, number>(); for (const v of contract.values) need.set(key(v), (need.get(key(v)) ?? 0) + 1);
    let extra = 0;
    for (const v of last.values!) { const k = key(v); if ((need.get(k) ?? 0) > 0) need.set(k, need.get(k)! - 1); else extra += 1; }
    const covered = [...need.values()].every((c) => c === 0);
    // 1.4.2 (T1 defect-class P2 on 9eea14a1): only a covering, single-family chain against the requested direction is a
    // PROVEN contradiction (INCORRECT). A terminal relation that does not cover the compared values, mixes families or has
    // no strict link is unsupported (UNVERIFIED): it may be a true side remark such as "Since 3 > 2, ...".
    if (fam && strict && covered && contract.direction && fam !== contract.direction) findings.push(`worked_example_comparison_direction_false:${exampleKey}`);
    else if (!fam || !strict || !covered || (contract.direction && fam !== contract.direction)) findings.push(`worked_example_comparison_unbound:${exampleKey}`);
    else if (extra) findings.push(`worked_example_comparison_extraneous_value:${exampleKey}`);
  }
  // 1.2.0: the value-membership heuristic (`problem_unbound`) is RETIRED as a finding. The problem contract + terminal answer
  // above is the decisive binding, and membership falsely failed correct standard methods (e.g. 3/4 of 12 via 12/4=3, 3x3=9).
  if (!numerals || numerals.length === 0) findings.push(`worked_example_problem_not_determinable:${exampleKey}`);
  return { findings, relations: verified };
}

/**
 * Per-example verdict (owner 12-11: never misrepresent correct content as false merely because it cannot be parsed).
 *  INCORRECT  - a false relation, or a solution that does not answer the stated problem (wrong result, contradicted final
 *               answer, wrong/unbound ordering).
 *  UNVERIFIED - nothing was found FALSE, but the example could not be machine-verified (unsupported problem wording,
 *               unparseable step, no numerals, unstructured scene, ambiguous final answer). Ineligible, never PASS, and
 *               says nothing about the content's mathematical correctness.
 *  VERIFIED   - no finding.
 * S5 fails on both INCORRECT and UNVERIFIED; the verdict only states WHY.
 */
export type WorkedExampleVerdict = "VERIFIED" | "UNVERIFIED" | "INCORRECT";
// 1.3.1: INCORRECT only for PROVEN contradictions (T1 probe of a68b9488). prose_result_disagreement (a stray numeral) and
// every *_unverified / *_unbound / *_extraneous finding are UNVERIFIED.
const INCORRECT = /^(worked_example_(step_false|result_mismatch|prose_answer_mismatch|prose_comparison_false|prose_relation_false|comparison_direction_false)|math_relation_false):/;
export const verdictFor = (findings: readonly string[]): WorkedExampleVerdict =>
  findings.some((f) => INCORRECT.test(f)) ? "INCORRECT" : findings.length ? "UNVERIFIED" : "VERIFIED";

export type ClaimOutcome = "VERIFIED_CORRECT" | "VERIFIED_INCORRECT" | "UNSUPPORTED_OR_UNVERIFIED";
const outcomeFor = (findings: readonly string[]): ClaimOutcome => {
  const verdict = verdictFor(findings);
  return verdict === "VERIFIED" ? "VERIFIED_CORRECT" : verdict === "INCORRECT" ? "VERIFIED_INCORRECT" : "UNSUPPORTED_OR_UNVERIFIED";
};

type Example = { key: string; hash: string; findings: string[]; relations: number };
/** Per-example verdicts with finding ids (no example text). */
export function workedExampleVerdicts(input: { artifacts: readonly FactoryArtifact[] }): { key: string; verdict: WorkedExampleVerdict; outcome: ClaimOutcome; findings: string[] }[] {
  return collectExamples(input.artifacts).map((e) => ({ key: e.key, outcome: outcomeFor(e.findings), verdict: verdictFor(e.findings), findings: e.findings }));
}

export function checkWorkedExamples(input: { artifacts: readonly FactoryArtifact[]; authorProviders: readonly PinnedProvider[] }): CheckOutcome {
  const examples = collectExamples(input.artifacts);
  const findings: string[] = [];
  for (const e of examples) findings.push(...e.findings);
  const authorFamilies = input.authorProviders.map((p) => (Object.hasOwn(PINNED_MODELS, p) ? PINNED_MODELS[p].family : null));
  const evidence = { examples: examples.map((e) => ({ key: e.key, hash: e.hash, relations: e.relations, findings: e.findings.length, outcome: outcomeFor(e.findings), verdict: verdictFor(e.findings) })),
    authorFamilies };
  return Object.freeze({ status: findings.length ? "FAIL" : "PASS", checker: WORKED_EXAMPLE_CHECKER.id, version: WORKED_EXAMPLE_CHECKER.version,
    evidenceHash: digest(`${WORKED_EXAMPLE_CHECKER.id}@${WORKED_EXAMPLE_CHECKER.version}`, { evidence, findings }), findings: Object.freeze(findings) }) as CheckOutcome;
}

function collectExamples(artifacts: readonly FactoryArtifact[]): Example[] {
  const examples: Example[] = [];
  for (const a of artifacts) {
    if (a.payload.kind !== "LESSON") continue;
    for (const scene of (a.payload.candidate.scenes ?? []) as readonly { id: string; purpose: string; teaching?: { blocks?: readonly Block[] } }[]) {
      const all = scene.teaching?.blocks ?? [];
      const blocks = all.filter((b) => b && (b.type === "WORKED_SOLUTION" || b.type === "STEP_REVEAL"));
      for (const b of blocks) {
        const k = `${a.id}:${scene.id}:${String(b.id)}`;
        const shape = b.type === "STEP_REVEAL" ? { problem: (b as { question?: unknown }).question, steps: b.steps } : b;
        examples.push({ key: k, hash: workedExampleHash(b), ...verifyBlock(k, shape) });
      }
      all.filter((b) => b && b.type === "EQUATION").forEach((b, i) => {
        const k = `${a.id}:${scene.id}:eq${i}`, tex = String((b as { tex?: unknown }).tex ?? "");
        const quantities: Q[] = [];
        const r = analyse(tex, new Set(), quantities);
        const f = r.some((x) => x.status === "FALSE") ? [`math_relation_false:${k}`]
          : quantities.length || !r.length || r.some((x) => x.status === "UNPARSEABLE") ? [`math_relation_unparseable:${k}`] : [];
        examples.push({ key: k, hash: workedExampleHash(b), findings: f, relations: r.filter((x) => x.status === "TRUE").length });
      });
      if (scene.purpose === "MODEL_WORKED_EXAMPLE" && blocks.length === 0) {
        const k = `${a.id}:${scene.id}`;
        examples.push({ key: k, hash: workedExampleHash(scene), findings: [`worked_example_unstructured:${k}`], relations: 0 });
      }
    }
  }
  return examples;
}
