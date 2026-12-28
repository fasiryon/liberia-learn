/**
 * Shape problems written in plain text: do the given measures fit one real shape, and are there enough of them?
 * Lessons built from teaching blocks are checked by shapeProblems (teaching/models/geometry.ts); this reads the words.
 * Only plain, certain contradictions are named. A text that shows a pupil's mistake, asks whether a shape can exist,
 * or points at a picture is left to the reviewer. Passing says nothing about the rest of the lesson.
 */
export type ShapeFault = Readonly<{ code: string; why: string; text: string }>;

const LENGTH = String.raw`(\d+(?:\.\d+)?)\s*(?:-\s*)?(mm|cm|km|m|millimet(?:er|re)s?|centimet(?:er|re)s?|kilomet(?:er|re)s?|met(?:er|re)s?|feet|ft|inch(?:es)?|units?)?(?![\w²³^√]|\s*(?:square|squared|degrees?|°))`;
const IS = String.raw`(?:\s+of\s+(?:the|this|that)\s+(?:[a-z]+\s+)?[a-z]+(?=\s+(?:is|are|measures?)\b))?(?:\s+(?:length|lengths|measure|measures|measuring))?\s*(?:of|is|are|=|:|measures?|measuring)?\s*(?:about\s+)?`;
const UNIT: readonly [RegExp, string][] = [[/^(mm|millimet)/, "mm"], [/^(cm|centimet)/, "cm"], [/^(km|kilomet)/, "km"], [/^m/, "m"], [/^f/, "ft"], [/^i/, "in"]];
const SHAPES: readonly [string, RegExp][] = [["triangle", /triang(?:le|ular)/i], ["trapezoid", /trapez(?:oid|ium)/i], ["rhombus", /rhombus/i],
  ["other", /rectang|\bsquares?\b(?!\s*(?:m|cm|km|mm|f|units?)\w*)|parallelogram|hexagon|pentagon|circle|prism|pyramid|cone\b|cylinder/i]];
const NOT_A_CLAIM = /mistake|incorrect|wrong|\berror\b|impossible|\b(?:says|claims|thinks|believes)\b|can (?:you|these|this|a triangle|the)|(?:is|are) (?:it|they|these|this) (?:a )?(?:possible|triangle)|inequality|true or false/i;
const PICTURE = /diagram|figure|picture|drawing|\bshown\b|sketch below/i;
const ASKS = /\b(?:find|calculate|determine|compute|work out|what is|how (?:much|many|long))\b/i;

type Length = { value: number; unit: string };
const length = (value: string, unit?: string): Length => ({ value: Number(value), unit: UNIT.find(([name]) => name.test((unit ?? "").toLowerCase()))?.[1] ?? "" });
/** Every length that follows the word, once each. */
function after(text: string, word: string): Length[] {
  const found = [...text.matchAll(new RegExp(String.raw`\b${word}${IS}${LENGTH}`, "gi"))].map((m) => length(m[1], m[2]));
  return found.filter((one, i) => found.findIndex((other) => other.value === one.value && other.unit === one.unit) === i);
}
/** The first list of `least` or more lengths that follows the word. */
function listAfter(text: string, word: string, least: number): Length[] {
  for (const start of text.matchAll(new RegExp(String.raw`\b${word}${IS}(?=\d)`, "gi"))) {
    const run = new RegExp(String.raw`^${LENGTH}(?:(?:\s*,\s*(?:and\s+)?|\s+(?:and|by)\s+)${LENGTH})*`, "i").exec(text.slice(start.index! + start[0].length))?.[0];
    const all = run ? [...run.matchAll(new RegExp(LENGTH, "gi"))].map((m) => length(m[1], m[2])) : [];
    if (all.length >= least) return all;
  }
  return [];
}
const oneUnit = (all: readonly Length[]) => new Set(all.map((one) => one.unit).filter(Boolean)).size <= 1;
const close = (a: number, b: number, rounded: boolean) => Math.abs(a - b) <= (rounded ? 0.55 : Math.max(0.06, b * 0.01));
const show = (value: number) => String(Math.round(value * 100) / 100);

/** The quantities a question leaves open. "Its area is 32" or "with an area of 32" gives the area; "find the area" asks for it. */
function askedFor(text: string): { area: boolean; perimeter: boolean } {
  const open = (word: string) => text.split(/(?<=[.!?;])\s+/).some((sentence) => {
    const from = sentence.search(ASKS); if (from < 0) return false;
    return [...sentence.slice(from).matchAll(new RegExp(String.raw`\b${word}\b(?!${IS}\d)`, "gi"))].some((at) => {
      // "Find the height using the area" names the area without asking for it.
      const before = sentence.slice(from, from + at.index!);
      return !/\b(?:using|from|given|if|when|because|whose|with|has|have)\b/i.test(before);
    });
  });
  return { area: open("area"), perimeter: open("perimeter") };
}

function triangle(text: string): Omit<ShapeFault, "text">[] {
  const short = /\b(\d+)\s*[-–,]\s*(\d+)\s*[-–,]\s*(\d+)\s+(?:right[- ])?triangle/i.exec(text) ?? /triangle\s+(\d+)\s*[-–,]\s*(\d+)\s*[-–,]\s*(?:and\s+)?(\d+)\b/i.exec(text);
  const sides = short ? short.slice(1, 4).map((value) => length(value)) : listAfter(text, "sides?", 3);
  const base = after(text, "base"), height = after(text, "(?:height|altitude)");
  if (sides.length !== 3 || base.length > 1 || height.length > 1 || !oneUnit([...sides, ...base, ...height])) return [];
  const [a, b, c] = sides.map((one) => one.value).sort((x, y) => x - y);
  if (a + b <= c) return [{ code: "triangle_cannot_exist", why: `No triangle has sides ${a}, ${b} and ${c}.` }];
  if (!base.length) return [];
  const side = base[0].value;
  if (![a, b, c].includes(side)) return [{ code: "triangle_base_not_a_side", why: `The base ${side} is not one of the sides ${a}, ${b} and ${c}.` }];
  const s = (a + b + c) / 2, real = 2 * Math.sqrt(s * (s - a) * (s - b) * (s - c)) / side;
  return height.length && !close(height[0].value, real, /about|approx|≈|round/i.test(text))
    ? [{ code: "triangle_height_wrong", why: `With sides ${a}, ${b} and ${c}, the height on the base ${side} is ${show(real)}, not ${height[0].value}.` }] : [];
}

/** How far a written measure may be from the real one: 5.4 stands for 5.35 to 5.45. A whole number is taken as exact unless the text says it is rounded. */
const slack = (value: number, rounded: boolean) => rounded ? 0.55 : Number.isInteger(value) ? 0 : 0.5 / 10 ** (String(value).split(".")[1]?.length ?? 0);
/** Whether two parallel sides and two slanted sides close at this height. A slanted side is never shorter than the height. */
function closes(p: number, q: number, l: number, r: number, h: number, rounded = false): boolean {
  const dh = slack(h, rounded), gap = Math.abs(p - q), room = Math.max(0.06, gap * 0.01) + slack(p, rounded) + slack(q, rounded);
  if ([l, r].some((leg) => leg + slack(leg, rounded) < h - dh)) return false;
  const reach = (leg: number) => { const d = slack(leg, rounded), root = (a: number, b: number) => Math.sqrt(Math.max(0, a * a - b * b)); return [root(Math.max(0, leg - d), h + dh), root(leg + d, h - dh)]; };
  const [x0, x1] = reach(l), [y0, y1] = reach(r), within = (from: number, to: number) => gap >= from - room && gap <= to + room;
  return within(x0 + y0, x1 + y1) || within(Math.max(0, x0 - y1, y0 - x1), Math.max(x1 - y0, y1 - x0));
}
const LEG = "(?:legs?|slant(?:ed|ing)? sides?|non-parallel sides?)";
const LEGS = "(?:legs|slant(?:ed|ing)? sides|non-parallel sides|other (?:two )?sides)";
/** Words that take a statement back, or leave it open, when they stand before it in the same clause. */
const TAKEN_BACK = /\b(?:not|no|never|neither|nor|none|cannot|without|unless|whether|unknown|might|may|could|would|only if|false|(?:asks?|wonders?|checks?|see|decide) if|un(?:likely|certain|clear)|(?:almost|nearly|about|roughly|approximately) (?:a )?(?:equal|congruent|isosceles|right|the same)|(?:another|different|other) (?:isosceles|right))\b|n['’]t\b/i;
/** "5 cm or longer" gives no length. */
const OR_MORE = /^[\d.]*\s*[a-z°]*\s*(?:long\s*)?,?\s*or (?:more|less|longer|shorter|greater|smaller|larger)\b/i;
/** Where a new clause starts, so "it is not right-angled, but its legs are equal" still says that the legs are equal. */
const CLAUSE = /[;:()]|\b(?:but|while|although|though|yet)\b|(?:,|\band)\s+(?=(?:and\s+)?(?:the|its|it|each|both|one|find|calculate|work out|where|which)\b)/gi;
/** The places where the text says this as a fact, and the places where it denies it or leaves it open. A question states nothing. */
function said(text: string, claim: RegExp): { yes: boolean; no: boolean } {
  let yes = false, no = false;
  for (const sentence of text.replace(/,\s*(?:however|of course|in fact|therefore)\s*,/gi, " ").split(/(?<=[.!?;])\s+/)) {
    // "Isosceles trapezoids have equal legs" is about all of them, not about this one.
    if (/^\W*(?:is|are|does|do|has|have|can|could|will|would)\b.*\?$/i.test(sentence) || /\btrapezoids\b|\btrapeziums\b|\btrapezia\b/i.test(sentence)) continue;
    for (const at of sentence.matchAll(new RegExp(claim.source, "gi"))) {
      const before = sentence.slice(0, at.index), start = [...before.matchAll(CLAUSE)].at(-1);
      const words = before.slice(start ? start.index! + start[0].length : 0) + at[0].replace(/non-parallel/gi, "");
      const rest = sentence.slice(at.index! + at[0].length);
      if (TAKEN_BACK.test(words) || /\bnon[- ]$/i.test(before) || OR_MORE.test(rest) || /^\s*(?:is|are)\s+(?:not|false|unknown)\b/i.test(rest)) no = true; else yes = true;
    }
  }
  return { yes, no };
}
/**
 * Equal slanted sides, in words that say so: "isosceles", "equal legs", "the legs are equal", "both legs are 5 cm", "each base
 * angle is 60 degrees". "Both legs are unknown" names two legs and says nothing about their lengths. One denial outweighs all.
 */
function equalLegs(text: string): boolean {
  const ENDS = "base angles", LINK = "(?:,?\\s+(?:that|which|are|is|have|has|a|length|of|measures?|measuring|being))*", END = "(?=\\s*(?:$|[.,;:)?!])|\\s+(?:in length|to|lengths?|and|with|at|each|measures?|\\d))";
  const claims = [
    /\bisosceles\b/,
    new RegExp(String.raw`\b(?:equal|congruent|same[- ]length)(?:[- ]length)? (?:${LEGS}|${ENDS})\b`),
    new RegExp(String.raw`(?<!\b(?:sum|total|difference|product) of (?:the |its )?(?:two |both )?)\b(?:${LEGS}|${ENDS})\b(?![^.;]{0,30}\b(?:together|combined|total|sum)\b)[^.;]{0,30}?\b(?:(?:equal|congruent)${END}(?!\s+to\s+[\d.]+\s*[a-z]*\s*(?:,|and)\s*\d)|(?:the )?same (?:length|size|measure))`),
    new RegExp(String.raw`\b(?:each|both|every)(?: one)?(?: of)?(?: the| its)?(?: two)? (?:${LEG}|base angles?)(?: at the [a-z]+(?: [a-z]+)?)?${LINK}(?: about)?\s+\d`),
    new RegExp(String.raw`\b(?:${LEGS}|${ENDS})${LINK}\s+(?:each|both)${LINK}(?: about)?\s+\d`),
    new RegExp(String.raw`\b(?:${LEGS}|${ENDS})${LINK}(?: about)?\s+\d[\d.]*\s*[a-z°]*\s+(?:each|both)\b`),
  ];
  const all = claims.map((claim) => said(text, claim));
  const denied = new RegExp(String.raw`\bscalene\b|\bunequal (?:legs|slant\w* sides|sides)|\b${LEGS}\b[^.;]{0,30}\b(?:unequal|different|differ)\b|\bdifferent ${LEGS}`, "i").test(text);
  return !denied && all.some((one) => one.yes) && !all.some((one) => one.no);
}
/** The slanted sides, only when the text names them as sides of the shape. Other lengths in the text are not sides. */
function legsOf(text: string, parallel: readonly Length[], sides: readonly Length[]): Length[] {
  const list = listAfter(text, `(?:legs|slant(?:ed|ing)? sides|non-parallel sides|other (?:two )?sides)(?: (?:each|both|that|which))?`, 2);
  if (list.length === 2) return list;
  if (sides.length === 4 && parallel.length === 2) {
    const left = [...sides];
    for (const base of parallel) { const at = left.findIndex((one) => one.value === base.value); if (at >= 0) left.splice(at, 1); }
    if (left.length === 2) return left;
  }
  const apart = ["left (?:side|leg)", "right (?:side|leg)"].map((word) => after(text, word));
  if (apart.every((one) => one.length === 1)) return apart.flat();
  const named = after(text, `${LEG}(?:(?: (?:that|which))?(?: (?:are|is|have|has))? (?:each|both))?`);
  if (named.length !== 1) return named.length === 2 ? named : [];
  // Two sides of the same length are listed once above, so "the other leg is 5 cm" counts only when a first one was given too.
  const second = new RegExp(String.raw`\b(?:another|other|second) ${LEG}${IS}\d`, "i").test(text) && [...text.matchAll(new RegExp(String.raw`\b${LEG}(?: each)?${IS}${LENGTH}`, "gi"))].length > 1;
  return second || equalLegs(text) ? [named[0], named[0]] : named;
}
/**
 * Which questions the given measures settle. Two different parallel sides leave two things open: how high the shape is and
 * how far one end leans. One angle settles neither, so it counts only with something that ties it to the rest of the shape.
 */
function settled(text: string, parallel: readonly Length[], legs: readonly Length[], sides: readonly Length[], hasHeight: boolean): { area: boolean; perimeter: boolean } {
  const sentences = text.split(/(?<=[.!?;])\s+/), given = (word: string) => new RegExp(String.raw`\b${word}\b${IS}\d`, "i").test(text);
  // "Less than 60 degrees" gives no angle, and neither does a turn, a sum or an angle between the diagonals.
  const measure = (value: string) => new RegExp(String.raw`(?<!\b(?:less|more|greater|smaller|larger|bigger) than |\b(?:under|over|below|above|between|at least|at most|nearly|almost|up to) |[\d.])(${value})\s*(?:-\s*)?(?:°|degrees?)`, "gi");
  const corners = sentences.filter((one) => !/diagonal|\b(?:turn|rotat|add|sum|total|together)/i.test(one)).join(" ");
  const angle = [...corners.matchAll(measure(String.raw`\d+(?:\.\d+)?`))].some((m) => Number(m[1]) > 0 && Number(m[1]) < 180 && Number(m[1]) !== 90 && said(corners, measure(m[1].replace(".", "\\."))).yes);
  const isosceles = equalLegs(text);
  // The height also stands at a right angle to the bases. That says nothing about the sides.
  const square = sentences.filter((one) => !/height|altitude|perpendicular|diagonal|\b(?:turn|rotat|add|sum|total|together)/i.test(one)).join(" ");
  const right = said(text, /\bright[- ]angled\b|\bright trapez/).yes || said(square, /\bright angles?\b(?!-)/).yes || said(square, measure("90")).yes;
  // Two angles at the ends of one parallel side. Two that make 180 can stand at one leg and then say the same thing twice.
  const pair = /base angles?\b[^.]*?(\d+(?:\.\d+)?)\s*(?:°|degrees?)?\s*(?:,|and)\s*(\d+(?:\.\d+)?)\s*(?:°|degrees?)/i.exec(text), ends = !!pair && Number(pair[1]) + Number(pair[2]) !== 180;
  const joined = legs.length > 0 && sentences.some((one) => new RegExp(LEG, "i").test(one) && /\d\s*(?:°|degrees?)/i.test(one) && /\b(?:makes?|meets?|forms?|inclined|between)\b/i.test(one));
  const two = parallel.length === 2, different = two && parallel[0].value !== parallel[1].value, slanted = legs.length === 1 && /slant/i.test(text);
  const height = hasHeight || (two && given("area")), around = given("perimeter");
  const shape = different && (legs.length === 2 || (isosceles && (angle || height || around)) || (right && (angle || height || slanted || around)) || ends);
  return {
    area: height || shape || (joined && angle),
    perimeter: sides.length === 4 || (two && legs.length === 2) || shape || (two && !different && height && (isosceles || right || angle)),
  };
}
function trapezoid(text: string, whole = text): Omit<ShapeFault, "text">[] {
  const sides = listAfter(text, "sides?", 4), height = after(text, "(?:height|altitude|(?:perpendicular )?distance between (?:them|the parallel sides))");
  const named = listAfter(text, "(?:parallel sides|bases)(?: (?:that|which))?", 2);
  const pair = named.length === 2 ? named : [...after(text, "(?:top|shorter|smaller|upper|first|one)(?: (?:parallel )?(?:side|base))?"), ...after(text, "(?:bottom|longer|larger|lower|second|other)(?: (?:parallel )?(?:side|base))?")];
  const parallel = pair.length === 2 ? pair : [];
  const every = [...text.matchAll(new RegExp(LENGTH.replace(")?(?!", ")(?!"), "gi"))].length, faults: Omit<ShapeFault, "text">[] = [];
  const legs = legsOf(text, parallel, sides), rounded = /about|approx|≈|round/i.test(text), all = [...parallel, ...legs, ...height];
  if (legs.length && height.length <= 1 && oneUnit(all)) {
    const [l, r] = legs.map((one) => one.value), h = height[0]?.value, short = h !== undefined && legs.find((leg) => leg.value + slack(leg.value, rounded) < h - slack(h, rounded));
    if (short) faults.push({ code: "trapezoid_cannot_exist", why: `A slanted side of ${short.value} cannot reach a height of ${h}.` });
    else if (parallel.length === 2 && legs.length === 2) {
      const [p, q] = parallel.map((one) => one.value), gap = Math.abs(p - q), room = [p, q, l, r].reduce((sum, value) => sum + slack(value, rounded), 0);
      const fits = h !== undefined ? closes(p, q, l, r, h, rounded) : gap === 0 ? Math.abs(l - r) <= room : l + r + room > gap && Math.abs(l - r) - room < gap;
      if (!fits) faults.push({ code: "trapezoid_cannot_exist", why: `No trapezoid has parallel sides ${p} and ${q} and slanted sides ${l} and ${r}${h === undefined ? "" : ` with height ${h}`}.` });
    }
  }
  if (every && !PICTURE.test(whole)) {
    const asked = askedFor(text), enough = settled(text, parallel, legs, sides, height.length > 0);
    if (asked.area) {
      if (parallel.length < 2) faults.push({ code: "trapezoid_parallel_sides_missing", why: "The area needs the two parallel sides, and the text does not say which they are." });
      if (!enough.area) faults.push({ code: "trapezoid_height_missing", why: "The area needs the height, and the text does not give it or enough to work it out." });
    }
    if (asked.perimeter && !enough.perimeter) faults.push({ code: "trapezoid_side_missing", why: "The perimeter needs all four sides, and the text does not give them or enough to work them out." });
  }
  if (!faults.some((fault) => fault.code === "trapezoid_cannot_exist") && sides.length === 4 && height.length === 1 && oneUnit([...sides, ...height])) {
    const v = sides.map((one) => one.value), h = height[0].value;
    const fits = [[0, 1, 2, 3], [0, 2, 1, 3], [0, 3, 1, 2], [1, 2, 0, 3], [1, 3, 0, 2], [2, 3, 0, 1]].some(([p, q, l, r]) => closes(v[p], v[q], v[l], v[r], h, rounded));
    if (!fits) faults.push({ code: "trapezoid_cannot_exist", why: `No trapezoid has sides ${v.join(", ")} and height ${h}.` });
  }
  return faults;
}

function rhombus(text: string): Omit<ShapeFault, "text">[] {
  const side = after(text, "sides?"), two = listAfter(text, "diagonals", 2), diagonals = two.length === 2 ? two : after(text, "diagonal");
  if (side.length !== 1 || !diagonals.length || diagonals.length > 2 || !oneUnit([...side, ...diagonals])) return [];
  const s = side[0].value, [d, e] = diagonals.map((one) => one.value);
  const fits = d < 2 * s && (e === undefined || close(Math.hypot(d, e) / 2, s, /about|approx|≈|round/i.test(text)));
  return fits ? [] : [{ code: "rhombus_cannot_exist", why: `No rhombus has side ${s} and diagonal${e === undefined ? "" : "s"} ${diagonals.map((one) => one.value).join(" and ")}.` }];
}

type Stretch = { shape: string; text: string; name?: string };
const ORDER = ["first", "second", "third", "fourth"];
const measuresOf = (text: string) => listAfter(text, "(?:sides?|bases|diagonals|parallel sides)", 2).length > 0;
/**
 * Which of the shapes of one kind this sentence is about: a number in `known`, or -1 for a new one.
 * "A second triangle", "another triangle", "triangle DEF" and a sentence that starts with "A triangle" open a new one.
 * "The triangle", "its height" and "triangle ABC" again go on with the one that is meant.
 */
function which(sentence: string, word: RegExp, known: Stretch[]): { at: number; name?: string } {
  const noun = `(?:${word.source})`, name = new RegExp(`(?:${word.source.replace(/[a-z]/, (first) => `[${first}${first.toUpperCase()}]`)})\\s+([A-Z]{1,4})\\b`).exec(sentence)?.[1];
  if (name) {
    const same = known.findIndex((one) => one.name === name); if (same >= 0) return { at: same, name };
    const last = known.length - 1; return { at: last >= 0 && !known[last].name && !(measuresOf(known[last].text) && measuresOf(sentence)) ? last : -1, name };
  }
  const counted = new RegExp(`\\b(${ORDER.join("|")}|other)\\s+(?:[\\w-]+\\s+){0,2}?${noun}`, "i").exec(sentence)?.[1].toLowerCase();
  if (counted) { const place = counted === "other" ? 1 : ORDER.indexOf(counted); return { at: place < known.length ? place : -1 }; }
  if (new RegExp(`\\banother\\s+(?:[\\w-]+\\s+){0,2}?${noun}`, "i").test(sentence)) return { at: -1 };
  const opens = new RegExp(`^(?:\\W*)(?:an?|one)\\s+(?:[\\w-]+\\s+){0,2}?${noun}`, "i").test(sentence) || (new RegExp(`\\ban?\\s+(?:[\\w-]+\\s+){0,2}?${noun}\\b[^.]*\\b(?:with|whose|having|that has)\\b`, "i").test(sentence) && measuresOf(sentence));
  return { at: opens ? -1 : known.length - 1 };
}
/** One stretch of text for each shape, in groups: a new group starts where a sentence names another kind of shape. */
function stretches(text: string): Stretch[][] {
  const out: Stretch[][] = [];
  const kinds = SHAPES.map(([, word]) => word.source).slice(0, 3).join("|");
  for (const sentence of text.split(new RegExp(`(?<=[.!?])\\s+(?=[A-Z0-9*(])|,?\\s+(?:and|while|but)\\s+(?=(?:another|(?:a|the)\\s+(?:second|third|other))\\s+(?:[\\w-]+\\s+){0,2}?(?:${kinds}))`))) {
    const kind = SHAPES.map(([shape, word]) => ({ shape, word, at: sentence.search(word) })).filter((one) => one.at >= 0).sort((a, b) => a.at - b.at)[0];
    const group = out.at(-1), about = kind?.shape ?? group?.[0].shape; if (!about) continue;
    if (!group || group[0].shape !== about) { out.push([{ shape: about, text: sentence, name: kind && which(sentence, kind.word, []).name }]); continue; }
    if (ASKS.test(sentence) && /\b(?:of|for) (?:each|both|all|every)\b/i.test(sentence)) { for (const one of group) one.text += ` ${sentence}`; continue; }
    const { at, name } = kind ? which(sentence, kind.word, group) : { at: group.length - 1, name: undefined };
    if (at < 0) group.push({ shape: about, text: sentence, name }); else { group[at].text += ` ${sentence}`; group[at].name ??= name; }
  }
  return out;
}
const CHECKS: Readonly<Record<string, (text: string, whole: string) => Omit<ShapeFault, "text">[]>> = { triangle, trapezoid, rhombus };

export function shapeFaultsInText(text: string): ShapeFault[] {
  return text.split(/\n+|(?<=[.!?:;]\s+)(?=\(?\d{1,2}[.)]\s+[A-Z])/).flatMap((part) => stretches(part.replace(/[*_`$\\]/g, "").replace(/\s+/g, " ").trim()))
    .flatMap((group) => {
      // "Which one is impossible?" speaks about every shape before it.
      const whole = group.map((one) => one.text).join(" ");
      return NOT_A_CLAIM.test(whole) ? [] : group.flatMap((one) => (CHECKS[one.shape]?.(one.text, whole) ?? []).map((fault) => ({ ...fault, text: one.text.slice(0, 200) })));
    });
}

/** Every text in a lesson, however it is nested. Each fault once. */
export function shapeFaults(lesson: unknown): ShapeFault[] {
  const seen = new Map<string, ShapeFault>();
  const read = (value: unknown): void => {
    if (typeof value === "string") for (const fault of shapeFaultsInText(value)) seen.set(`${fault.code}:${fault.why}`, seen.get(`${fault.code}:${fault.why}`) ?? fault);
    else if (value && typeof value === "object") Object.values(value).forEach(read);
  };
  read(lesson);
  return [...seen.values()];
}

/** Nobody can approve a lesson with a shape that cannot exist, or a shape question that cannot be answered. */
export function assertShapesHold(lesson: { payload: unknown }): void {
  const faults = shapeFaults(lesson.payload);
  if (faults.length) throw Object.assign(new Error(`This lesson cannot be approved until its shape problems are right. ${faults.slice(0, 3).map((fault) => fault.why).join(" ")}`), { status: 422, code: "lesson_shape_faults", faults });
}
