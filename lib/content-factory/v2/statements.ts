/**
 * Shared reading of authored statements (CoS-INTERIM REVISE 12-18 on 4a306cfe and 7ded2a77): the scoring binding, the
 * lesson method check and C5 working checks all ask the same two questions of authored prose: which RESULTS does it
 * state, and are the EQUATIONS it states true? Presence of the right value is never enough: every competing result
 * and every false equation counts against the text. Deterministic, no model, no repair.
 */

import { parseTex, segmentMath, texToPlain, unknownTexCommands, type MathNode } from "@/lib/learner-experience/math/tex";

const NUMBER_WORD: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100 };
const UNITS = "one|two|three|four|five|six|seven|eight|nine";

/** A number beside a fraction stays apart from it: "1\\frac{3}{4}" is 1 3/4, never 13/4. */
const apart = (node: MathNode): MathNode => node.t !== "row" ? node : { t: "row", items: node.items.flatMap((item, i) => {
  const before = node.items[i - 1];
  const touches = before && [before, item].some((x) => x.t === "frac") && [before, item].every((x) => x.t === "frac" || x.t === "num");
  return touches ? [{ t: "space" } as const, apart(item)] : [apart(item)];
}) };
const mathText = (tex: string): string => unknownTexCommands(tex).length ? ` ${tex} `
  : texToPlain(apart(parseTex(tex))).replace(/·/g, "×").replace(/−/g, "-").replace(/(^|[(=×÷+*/-]\s*)- (?=\d)/g, "$1-");

/**
 * School TeX read as plain mathematics ("$\\frac{3}{4}$ of 8" -> "3/4 of 8"), by the same reader that draws the pupil's page.
 * Mathematics that reader cannot draw stays as written, and unreadMath() names it, so no check passes what it could not read.
 */
export const plainMath = (text: string) => segmentMath(text.replace(/\*\*/g, "").replace(/__(?=[^\s_])([^_]+)__/g, "$1")) // bold marks are not mathematics
  .map((s) => (s.kind !== "math" ? s.text : s.display ? `\n${mathText(s.tex)}\n` : mathText(s.tex))).join("")
  .replace(/(\d?)\$([^$\n]*)\$(\d?)/g, (_m, before: string, inner: string, after: string) => `${before && `${before} `}${inner}${after && ` ${after}`}`)
  .replace(/(\d)[ \t]*\/[ \t]*(?=\d)/g, "$1/");
/** Commands left over after plainMath: mathematics no check and no page can read. */
export const unreadMath = (text: string): string[] => unknownTexCommands(plainMath(text)).map((name) => `\\${name}`);

/** Unicode minus and dash ranges normalised, so "-7", "−7" and "13–14" read as signed numbers and two numbers. */
export const normalise = (text: string) => plainMath(text).replace(/−/g, "-").replace(/(\d)[ \t]*[-–—][ \t]*(?=\d)/g, "$1 to ");

/** Number words read as digits ("fourteen" -> 14, "twenty-one" -> 21). */
export const digitsForWords = (text: string) => text
  .replace(new RegExp(`\\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[- ](${UNITS})\\b`, "gi"), (_m, t: string, u: string) => String(NUMBER_WORD[t.toLowerCase()] + NUMBER_WORD[u.toLowerCase()]))
  .replace(new RegExp(`\\b(${Object.keys(NUMBER_WORD).join("|")})\\b`, "gi"), (m) => String(NUMBER_WORD[m.toLowerCase()]));

/** Sentences, split after . ! ? ; and at line breaks, normalised. */
export const sentencesOf = (text: string) => normalise(text).split(/(?<=[.!?;])\s+|\n+/).map((x) => x.trim()).filter(Boolean);

const NUM = String.raw`-?\d+(?:\.\d+)?`;
const VALUE = String.raw`-?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?`;
const OPERATORS: Record<string, (a: number, b: number) => number> = {
  "+": (a, b) => a + b, "-": (a, b) => a - b, "×": (a, b) => a * b, "x": (a, b) => a * b, "*": (a, b) => a * b, "÷": (a, b) => a / b,
};

const OP = String.raw`[ \t]*[+\-×x*÷][ \t]*`;
const AMOUNT = String.raw`(?:(?:\d+[ \t]+)?\d+\/\d+|${NUM})`; // 1 3/4, 3/4 or 8
const BRACKET = String.raw`\([ \t]*${AMOUNT}(?:${OP}${AMOUNT})*[ \t]*\)`;
/** One side of an equation, on one line: a dash that starts the next line is a list mark, not a minus sign. */
const SIDE = String.raw`(?:${AMOUNT}|${BRACKET})(?:${OP}(?:${AMOUNT}|${BRACKET}))*`;
/** The value of a side, in arithmetic order. Operator and signed operand are read apart, so subtraction is never a range. */
function valueOf(side: string): number {
  const expression = side.replace(new RegExp(BRACKET, "g"), (b) => String(valueOf(b.slice(1, -1).trim())))
    .replace(/(?:(\d+)[ \t]+)?(\d+)\/(\d+)/g, (_m, whole: string | undefined, a: string, b: string) => String(Number(whole ?? 0) + Number(a) / Number(b)));
  const first = expression.match(new RegExp("^" + NUM))![0];
  let sum = 0, term = Number(first);
  for (const [, op, operand] of expression.slice(first.length).matchAll(new RegExp(String.raw`([+\-×x*÷])\s*(${NUM})`, "g"))) {
    if (op === "+" || op === "-") { sum += term; term = op === "+" ? Number(operand) : -Number(operand); }
    else term = OPERATORS[op](term, Number(operand));
  }
  return sum + term;
}
const same = (a: number, b: number) => Math.abs(a - b) < 1e-9;
const hasOperator = (side: string) => /[\d)]\s*[+\-×x*÷]/.test(side);
/** The number of a label ("Step 1 - ...", "Group 1 = ...") names a thing. It is no part of the sum beside it. */
const withoutLabels = (text: string) => text.replace(/\b(step|example|picture|part|question|method)[ \t]+\d+[ \t]*(?=[-–:.)][ \t]|=)/gi, "$1 ").replace(/((?:^|[.:;])[ \t]*(?:[-*+][ \t]+)?(?:group|row|set|box|bag))[ \t]+\d+[ \t]*(?==)/gim, "$1 ");
/**
 * Every equation the text states between amounts and sums (+ - × x * ÷, brackets), with whether it is true. It may be written
 * either way round ("6 = 3 × 2") or run on: "8 ÷ 4 = 2 × 3 = 6" states three equal values, and is false. In "3/4 of 8 = 3 × 2"
 * the 8 belongs to "of", so it is not a side. "a/b" is a value, never a division, and without an operator nothing is claimed.
 * Only an explicit "=" is read; prose results are resultStatements(). An equation that cannot be read is never taken as true.
 */
export function equations(text: string): { text: string; holds: boolean }[] {
  const t = withoutLabels(digitsForWords(plainMath(text).replace(/\u2212/g, "-")).replace(/(?<=\d),(?=\d{3}(?!\d))/g, "")
    .replace(/(?<=[\d)])[ \t]+(?:equals?|is equal to)[ \t]+(?=[\d(])/gi, " = "));
  const out: { text: string; holds: boolean }[] = unreadMath(text).map((command) => ({ text: command, holds: false }));
  for (const m of t.matchAll(new RegExp(String.raw`(?<![\d/.])${SIDE}(?:[ \t]*=[ \t]*${SIDE})+(?![\d/])`, "g"))) {
    const sides = m[0].split(/\s*=\s*/);
    if (/\bof\s+$/i.test(t.slice(0, m.index)) && /^\d+(?:\.\d+)?$/.test(sides[0])) sides.shift();
    if (sides.length < 2 || !sides.some(hasOperator)) continue;
    const values = sides.map(valueOf);
    out.push({ text: m[0], holds: values.every((v) => same(v, values[0])) });
  }
  // Group steps (Atlas REVISE 12-20): "N (equal) groups of M [up to four describing words] <result verb> c" is checked
  // as N x M = c. A group phrase that states a result in the same clause but does not fit that shape cannot be
  // evaluated, so it counts as NOT holding: the scene is never credited on unread working and goes to review.
  for (const clause of t.split(/(?<=[.!?;:])\s+|\n+/)) {
    // Each group phrase's claim region ends where the next "K (equal) groups" phrase starts ("5 equal groups of 2, and
    // 3 groups make 6" is two statements, not a claim that 5 groups of 2 make 6).
    for (const group of clause.matchAll(/(?<![\d/.])(\d+)\s+(?:equal\s+)?groups?\s+of\s+(\d+)(?![\d/])/gi)) {
    const after = clause.slice(group.index! + group[0].length);
    const next = /(?<![\d/.])\d+\s+(?:equal\s+)?groups?\b/i.exec(after);
    const rest = next ? after.slice(0, next.index) : after;
    const evaluable = new RegExp(String.raw`^((?:\s+[a-z][a-z-]*){0,4}?),?(?:\s+(?:which|that))?\s+(?:gives?|giving|gets?|leaves?|makes?|making|comes? to|totals?|equals?|is|are|=)\s*(${SIDE})(?![\d/])`, "i").exec(rest);
    if (evaluable && !/\b(?:gives?|giving|gets?|leaves?|makes?|making|totals?|equals?|is|are|not|never|hardly|less|minus|plus|away)\b/i.test(evaluable[1])) {
      out.push({ text: clause.slice(group.index!, group.index! + group[0].length + evaluable[0].length), holds: same(Number(group[1]) * Number(group[2]), valueOf(evaluable[2])) });
    } else if (/\d/.test(rest)) {
      // Other wording is believed only in a named form with the true product straight after it ("and count 8", "make the 12 we had").
      // Everything else is not read, so it does not hold and goes to review.
      const said = NAMED_PRODUCT.exec(rest);
      const holds = !!said && same(Number(group[1]) * Number(group[2]), valueOf(said[1])) && !/\d/.test(rest.slice(said[0].length).replace(new RegExp(String.raw`^(?:\s*=\s*${SIDE})+(?![\d/])`), ""));
      out.push({ text: (group[0] + rest).trim(), holds });
    }
    }
  }
  return out;
}

/** After "N groups of M [one naming word]": the forms that state the product itself. */
const NAMED_PRODUCT = new RegExp(String.raw`^(?:\s+(?!(?:${"less|more|away|off|out|plus|minus|not|never|hardly|extra|fewer|left|removed|or|and|so|to|is"})\b)[a-z][a-z-]*)?(?:[,:]?\s+(?:or|and\s+count|so(?:\s+(?:you|we)\s+have|\s+there\s+are)?|to\s+(?:make|get)|that\s+is|for\s+a\s+total\s+of|makes?\s+(?:the|all)|is\s+the\s+same\s+as)|:|\s*\()\s*(${SIDE})(?![\d/])(?!\s*(?:more|fewer|less|times|short|extra)\b)`, "i");

/** What a worked scene is about: the counted total, and either the selected number or the groups made and taken. */
export type WorkedPicture = { total: number; selected?: number | null; groups?: number | null; takeGroups?: number | null };
const ONE_GROUP = /\b(?:each|every|one|1|a|per)\s+(?:equal\s+)?(?:group|part|share|pile|plate|bag|box|row|half|third|quarter|fourth|fifth|sixth|eighth|tenth)\b|\bin\s+each\b/i;
/** Whoever gets one share: "so each child gets 4" is a step about one group. */
const ONE_SHARE = /\b(?:each|every)\s+(?:child|person|learner|student|pupil|friend|one)\b/i;
const VERBS = "is|are|be|has|have|gets?|holds?|contains?|makes?|gives?|equals|needs?";
const FRACTION_OF = /(\d+)\/(\d+)\s+of\s+(?:the\s+)?(\d+)(?:[ \t]+[a-z]+){0,2}?[ \t]*(?:is|are|=|makes?|gives?|comes to|equals?|totals?)[ \t]*(\d+)(?![\d/])(?!\s*[+\-×x*÷]\s*\d)/gi;
/** Every "a/b of N is c" the text states is true. */
const fractionsOfHold = (text: string) => [...digitsForWords(normalise(text)).matchAll(FRACTION_OF)].every(([, a, b, n, c]) => same((Number(a) / Number(b)) * Number(n), Number(c)));
/**
 * "So ..." may state the answer or a step on the way. Each number in such a clause is judged by what the words before it are
 * about: one group (the size), k groups (k × size), the top or bottom number, or else the answer.
 * A step is accepted only when it is true of the picture. True equations and "a/b of N is c" have their own checks and are left out here.
 */
export function soStatementsHold(text: string, pic: WorkedPicture, result: string): boolean {
  const { total, selected, groups, takeGroups } = pic;
  const size = groups ? total / groups : null, top = selected ?? takeGroups, bottom = groups ?? total;
  const clauses: string[] = digitsForWords(normalise(text)).match(/\bso\b[^.;\n]*/gi) ?? [];
  return clauses.every((clause) => {
    for (const m of clause.matchAll(/(\d+)(?![\d/.])(?:\s+[a-z]+){0,3}\s+in\s+each\b|\bgroups\s+of\s+(\d+)(?![\d/.])/gi)) if (Number(m[1] ?? m[2]) !== size) return false;
    const rest = clause.replace(new RegExp(String.raw`${SIDE}(?:[ \t]*=[ \t]*${SIDE})+(?![\d/])`, "g"), (equation) => hasOperator(equation) ? "" : equation).replace(FRACTION_OF, "");
    // Counting a set: "so 3/8 of the caps are red" names the selected part, the other part, one item or the whole, over the total.
    if (selected != null) for (const [, a, b] of rest.matchAll(/(?<![\d/.])(\d+)\/(\d+)\s+of\s+the\b/gi)) if (Number(b) !== total || ![selected, total - selected, 1, total].includes(Number(a))) return false;
    let from = 0;
    return [...rest.matchAll(new RegExp(String.raw`(?:\b(${VERBS})|=)\s*(?:[a-z]+\s+){0,2}?(${AMOUNT})(?![\d/])(\s+(?:equal\s+)?groups?\b)?`, "gi"))].every((m) => {
      const about = rest.slice(from, m.index), value = m[2]; from = m.index + m[0].length;
      const n = valueOf(value), one = about.search(ONE_GROUP);
      const many = /(\d+)(?:\s+of\s+the\s+\d+)?\s+(?:equal\s+)?groups?\b/i.exec(one < 0 ? about : about.slice(0, one));
      if (value.includes("/")) { if (selected != null && /\bwhole\s+set\s*$/i.test(about)) return same(n, 1); if (groups && takeGroups) return same(n, (many ? Number(many[1]) : one >= 0 ? 1 : takeGroups) / groups); }
      else {
        if (/\b(?:bottom\s+number|denominator)\b/i.test(about)) return n === bottom;
        if (/\b(?:top\s+number|numerator)\b/i.test(about)) return n === top;
        if (m[3]) return n === groups || n === takeGroups;
        if (/\binto\s+\d+\s+(?:equal\s+)?groups?\s*$/i.test(about)) return n === size;
        if (many && size !== null) return n === Number(many[1]) * size;
        if (one >= 0 || size !== null && ONE_SHARE.test(about)) return n === size;
        // "So the total is 8" names the whole or gives the answer; "so the whole set has 8" names the whole.
        if (/\bwhole\s+set\s*$/i.test(about)) return n === total;
        if (/\btotal(?:\s+number)?\s*$/i.test(about)) return n === total || n === Number(result);
        // "So there are 9 caps" or "so we have 8" counts things in the picture; "so it is 9" gives an answer.
        if (/\bthere\s*$/i.test(about) || /^(?:has|have|needs?)$/i.test(m[1] ?? "")) return [total, top, size, ...(selected != null ? [total - selected] : []), Number(result)].includes(n);
      }
      return compact(value) === compact(result);
    });
  });
}

const compact = (v: string) => v.trim().replace(/\s*\/\s*/g, "/"); // 1 3/4 stays apart from 13/4
/**
 * Values the text states in a RESULT position: "Result: X", "the answer is X", "the fraction is X", "so ... is X",
 * "a/b of N is X" and "a/b of N = X". Each is a claim the verified result must equal.
 */
export function resultStatements(text: string, judged: { so: boolean } = { so: false }): string[] {
  const t = digitsForWords(normalise(text));
  const VALUE = SIDE; // "the answer is 2 × 3 = 6" states 6
  const patterns = [
    String.raw`\bresult\s*(?:is|:)\s*(${VALUE})`,
    String.raw`\b(?:the\s+)?answer\s*(?:is|:)\s*(${VALUE})`,
    String.raw`\bthe\s+fraction\s+(?:is|:)\s*(${VALUE})`,
    String.raw`\bso\b[^.;\n]*?\b(?:is|are|makes?|=)\s*(${VALUE})(?![\d/])`,
    String.raw`\d+\s*\/\s*\d+\s+of\s+\d+[ \t]*(?:is|=|makes?|gives?|comes to|equals?|totals?)[ \t]*(${VALUE})`,
  ];
  // With a picture, soStatementsHold judges "so" and "a/b of N is c" by what they are about.
  return (judged.so ? patterns.slice(0, 3) : patterns).flatMap((p) => [...t.matchAll(new RegExp(p, "gi"))].map((m) => hasOperator(m[1]) ? String(Math.round(valueOf(m[1]) * 1e9) / 1e9) : compact(m[1])));
}

/** A value the text explicitly calls wrong ("2/9 is wrong", "6 is not correct"). */
export function valuesCalledWrong(text: string): string[] {
  const t = digitsForWords(normalise(text));
  return [...t.matchAll(new RegExp(String.raw`(?<![\d/])(${VALUE})\s+is\s+(?:wrong|incorrect|not\s+(?:right|correct|the\s+answer))`, "gi"))].map((m) => compact(m[1]));
}

/** True when the text states no false equation, no result other than `result`, no untrue step of `pic`, and never calls `result` wrong. */
export function statesOnly(text: string, result: string, pic?: WorkedPicture): boolean {
  const r = compact(result);
  return equations(text).every((e) => e.holds) && resultStatements(text, { so: !!pic }).every((v) => v === r) && (!pic || soStatementsHold(text, pic, r) && fractionsOfHold(text)) && !valuesCalledWrong(text).includes(r);
}
