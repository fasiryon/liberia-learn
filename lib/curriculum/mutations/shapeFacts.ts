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
const PICTURE = /(?:diagram|figure|picture|drawing|\bshown\b|sketch below)(?!\s+only\b)/i;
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
/** Lengths in metric units as plain numbers in the smallest unit used; null when they cannot be compared. */
function compared(all: readonly Length[]): number[] | null {
  if (oneUnit(all)) return all.map((one) => one.value);
  const size: Readonly<Record<string, number>> = { mm: 1, cm: 10, m: 1000, km: 1000000 };
  if (all.some((one) => !size[one.unit])) return null;
  const least = Math.min(...all.map((one) => size[one.unit])); return all.map((one) => one.value * size[one.unit] / least);
}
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
  if (sides.length !== 3 || base.length > 1 || height.length > 1) return [];
  if (!oneUnit([...sides, ...base, ...height])) {
    const [a, b, c] = (compared(sides) ?? []).sort((x, y) => x - y);
    return a + b <= c ? [{ code: "triangle_cannot_exist", why: `No triangle has sides ${sides.map((one) => `${one.value} ${one.unit}`.trim()).join(", ")}.` }] : [];
  }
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
/** "5 cm or longer" and "at least 5 cm" give no length. */
const OPEN_ENDED = /\bor (?:more|less|longer|shorter|greater|smaller|larger|higher|lower)\b|\bat (?:least|most)\b/i;

/** What a text gives about one trapezoid. p and q are the parallel sides, l and r the other two. */
type Given = { p?: number; q?: number; l?: number; r?: number; height?: number; area?: number; perimeter?: number; ends?: readonly [number, number]; across?: boolean; angles: number[]; equal: boolean; right: boolean; slant: boolean; lean?: number; clash: boolean; units: Length[]; sides?: readonly number[] };
const NUM = String.raw`(\d+(?:\.\d+)?)`, UNITS = "(?:mm|cm|km|m|millimet(?:er|re)s?|centimet(?:er|re)s?|kilomet(?:er|re)s?|met(?:er|re)s?|feet|ft|inch(?:es)?|units?)", LONG = `${NUM}(?:[ -]?(${UNITS}))?(?: long)?`, DEG = `${NUM}(?: |-)?(?:°|degrees?)`;
const NAME = "trapez(?:oid|ium)(?: [a-z]{4}(?= (?:has|with|is)\\b))?", SIDES = "(?:legs|slant(?:ed|ing) sides|non-parallel sides|other (?:two )?sides)", SIDE = "(?:leg|slant(?:ed|ing) side|non-parallel side)", BE = "(?: is| are| of| measures?| that are)?(?: lengths?)?";
/**
 * Every phrase that may tie a trapezoid down. A sentence counts only when it is made of these phrases from its first word to
 * its last. Nothing is searched for inside other words, so a denial, a doubt, a limit or a condition is simply not on the list.
 */
const OF = "(?: of (?:a|an|the|this) (?:isosceles |right )?trapezoid)?";
const PHRASES: readonly [RegExp, (g: Given, m: RegExpExecArray) => void][] = ([
  [`(?:find|calculate|compute|determine|work out|what (?:is|are)) (?:the |its )?(?:area|perimeter)(?: and (?:the |its )?(?:area|perimeter))?(?: of)?(?: in (?:square )?${UNITS})?`, () => {}],
  ["(?:show your work(?:ing)?|(?:round|give) (?:your )?answers? to (?:the nearest (?:tenth|hundredth|whole number)|(?:one|two|\\d) decimal places?))", () => {}],
  [`isosceles(?: ${NAME})?`, (g) => { g.equal = true; }],
  [`(?:right-angled(?: ${NAME})?|right ${NAME})`, (g) => { g.right = true; }],
  [NAME, () => {}],
  ["trapezoid (?:plot|field|garden|roof|table)", () => {}],
  ["(?:plot|field|garden|roof|table) (?:is|is shaped like|has the shape of)(?= an? (?:trapez|isosceles|right))", () => {}],
  [`sides${BE} ${LONG}, ${LONG}, ${LONG},? and ${LONG}`, (g, m) => { if (g.sides) g.clash = true; g.sides = [m[1], m[3], m[5], m[7]].map(Number); g.units.push(...[1, 3, 5, 7].map((at) => length(m[at], m[at + 1]))); }],
  [`(?:parallel sides|bases)${OF}${BE} ${LONG} and ${LONG}`, (g, m) => { set(g, "p", m[1], m[2]); set(g, "q", m[3], m[4]); }],
  [`(?:(?:shorter|top|upper) (?:base|parallel side)|top)${BE} ${LONG}`, (g, m) => set(g, "p", m[1], m[2])],
  [`(?:(?:longer|bottom|lower) (?:base|parallel side)|bottom)${BE} ${LONG}`, (g, m) => set(g, "q", m[1], m[2])],
  [`(?:height|altitude|(?:perpendicular )?distance between (?:them|the parallel sides))${OF}${BE} ${LONG}`, (g, m) => set(g, "height", m[1], m[2])],
  [`perimeter${BE} ${LONG}`, (g, m) => set(g, "perimeter", m[1], m[2])],
  [`area${BE} ${NUM} (?:square (${UNITS})|(${UNITS})(?:²|2|\\^2))`, (g, m) => set(g, "area", m[1], m[2] ?? m[3])],
  [`${SIDES}${BE} ${LONG} and ${LONG}`, (g, m) => { set(g, "l", m[1], m[2]); set(g, "r", m[3], m[4]); }],
  [`(?:both (?:of the )?${SIDES}${BE}|each ${SIDE}${BE}|${SIDES} (?:are )?(?:both|each)(?: measure)?) ${LONG}`, both],
  [`${SIDES}${BE} ${LONG}(?: each)?`, both],
  [`(?:one )?${SIDE} of ${LONG} makes an angle of ${DEG} with the longer base`, (g, m) => { set(g, "l", m[1], m[2]); g.angles.push(Number(m[3])); g.lean = Number(m[3]); }],
  [`(left |one |first )?(${SIDE}|(?<=left )side)${BE} ${LONG}`, (g, m) => { set(g, "l", m[3], m[4]); g.slant ||= !m[1] && /slant/i.test(m[2]); }],
  [`(?:(?:right|other|another|second) ${SIDE}|right side)${BE} ${LONG}`, (g, m) => set(g, "r", m[1], m[2])],
  [`(?:(?:equal|congruent) (?:${SIDES}|base angles)|(?:${SIDES}|base angles) (?:are (?:equal|congruent)(?: in length)?|have the same (?:length|size)))`, (g) => { g.equal = true; }],
  [`(?:(?:one )?right angle|right angles|one angle(?: is| of) 90 ?(?:°|degrees))`, (g) => { g.right = true; }],
  [`(?:one )?(?:base )?angle(?: is| of| measures) ${DEG}`, (g, m) => { g.angles.push(Number(m[1])); }],
  [`(?:both base angles are|each base angle(?: is| measures)|base angles are both) ${DEG}`, (g, m) => { g.angles.push(Number(m[1])); g.equal = true; }],
  [`(?:base angles|angles at the (?:two )?ends of the (longer|shorter) base)(?: are| of) ${NUM}(?: ?(?:°|degrees))? and ${DEG}`, (g, m) => corners(g, Number(m[2]), Number(m[3]), m[1]?.toLowerCase())],
] as [string, (g: Given, m: RegExpExecArray) => void][]).map(([source, take]) => [new RegExp(source + "(?![\\w°.]\\w|\\w)", "iy"), take]);
const LEAD = /(?:(?:it is|it has|an?|the|this|its|has|is|with|two) )*/iy, JOIN = /(?:,? and |, | )/iy;
type Slot = "p" | "q" | "l" | "r" | "height" | "area" | "perimeter";
function set(g: Given, slot: Slot, value: string, unit?: string) {
  if (g[slot] !== undefined && g[slot] !== Number(value)) g.clash = true;
  g[slot] = Number(value); g.units.push(length(value, unit));
}
/** Two angles at one parallel side, kept as the two at the longer side. Those make less than 180 together; the two at the shorter side make more. */
function corners(g: Given, a: number, b: number, side?: string) {
  if (side === "shorter" || (!side && a + b > 180)) [a, b] = [180 - a, 180 - b];
  if (a <= 0 || b <= 0 || a + b > 180 || (g.ends && Math.max(Math.abs(Math.min(...g.ends) - Math.min(a, b)), Math.abs(Math.max(...g.ends) - Math.max(a, b))) > 0.05)) g.clash = true;
  if (side && a + b === 180) g.across = true;
  g.ends = [a, b];
}
function both(g: Given, m: RegExpExecArray) { set(g, "l", m[1], m[2]); set(g, "r", m[1], m[2]); g.equal = true; }
/**
 * Everything the text gives, or null as soon as one sentence is not made of the listed phrases: it might say anything.
 * With `measuredOnly` a sentence without a measure ("The farmer is happy.") is passed over, so the measures beside it are still compared.
 */
function given(text: string, measuredOnly = false): Given | null {
  const g: Given = { angles: [], equal: false, right: false, slant: false, clash: false, units: [] };
  const take = (pattern: RegExp, words: string, at: number) => { pattern.lastIndex = at; return pattern.exec(words); };
  for (const sentence of text.split(/(?<=[.!?;])\s+/)) {
    if (measuredOnly && !MEASURED.test(sentence) && !given(sentence)) continue;
    const words = sentence.replace(/^\W*(?:\d{1,2}[.)]\s+)?/, "").replace(/\s*[.!?;]+$/, "");
    if (/\?$/.test(sentence.trim()) && !/^what (?:is|are)\b/i.test(words)) return null;
    for (let at = 0; at < words.length;) {
      at += take(LEAD, words, at)![0].length;
      const hit = PHRASES.map(([pattern, use]) => ({ use, m: take(pattern, words, at) })).filter((one) => one.m).sort((a, b) => b.m![0].length - a.m![0].length)[0];
      if (!hit) return null;
      hit.use(g, hit.m!); at += hit.m![0].length;
      if (at < words.length) { const join = take(JOIN, words, at); if (!join) return null; at += join[0].length; }
    }
  }
  return g;
}
/**
 * Works the one shape out from what is given, and compares it with everything given. h is the height, x how far the shorter
 * parallel side stands in at one end. Without h the area stays open; without x the perimeter does.
 * "unchecked" is an answer of its own: something given was not compared. It never counts as fitting.
 */
type Solved = Readonly<{ h?: number; x?: number; verdict: "fits" | "contradicts" | "unchecked" }>;
const CONTRADICTS: Solved = { verdict: "contradicts" }, UNCHECKED: Solved = { verdict: "unchecked" };
function solved(g: Given): Solved {
  const rad = Math.PI / 180, cot = (angle: number) => 1 / Math.tan(angle * rad);
  if (g.clash || g.angles.some((one) => one <= 0 || one >= 180) || [g.p, g.q, g.l, g.r, g.height, g.area, g.perimeter, ...(g.sides ?? [])].some((one) => one !== undefined && one <= 0)) return CONTRADICTS;
  if (!oneUnit(g.units)) return UNCHECKED;
  if (g.sides) {
    // Four sides without saying which are parallel: every way to pair them that agrees with the named ones is worked out.
    const rest = { ...g, sides: undefined }, [a, b, c, d] = g.sides, holds = (pair: readonly number[], ...named: (number | undefined)[]) => {
      const left = [...pair]; return named.every((one) => { if (one === undefined) return true; const at = left.indexOf(one); if (at < 0) return false; left.splice(at, 1); return true; });
    };
    const ways = [[a, b, c, d], [a, c, b, d], [a, d, b, c], [b, c, a, d], [b, d, a, c], [c, d, a, b]].filter(([p, q, l, r]) => holds([p, q], g.p, g.q) && holds([l, r], g.l, g.r)).map(([p, q, l, r]) => solved({ ...rest, p, q, l, r }));
    const left = ways.filter((one) => one.verdict !== "contradicts");
    if (!left.length) return CONTRADICTS;
    return g.p !== undefined && g.q !== undefined ? left[0] : { verdict: left.some((one) => one.verdict === "fits") ? "fits" : "unchecked" };
  }
  if (g.p === undefined || g.q === undefined) return UNCHECKED;
  const near = (value: number | undefined, real: number) => value === undefined || Math.abs(value - real) <= Math.max(0.06, real * 0.01, slack(value, false)), turned = (value: number, real: number) => Math.abs(value - real) <= 0.55;
  const sum = g.p + g.q, gap = Math.abs(g.p - g.q), around = g.perimeter === undefined ? undefined : g.perimeter - sum;
  if (g.height !== undefined && !near(g.area, sum * g.height / 2)) return CONTRADICTS;
  // The two slanted sides together are longer than the gap they close.
  if (around !== undefined && around <= gap) return CONTRADICTS;
  if (gap === 0) return level(g, around, near, turned);
  let { l, r } = g;
  if (around !== undefined && l !== undefined && r === undefined) { r = around - l; if (r <= 0) return CONTRADICTS; }
  const right = g.right || g.angles.includes(90);
  if (g.equal && right) return CONTRADICTS;
  // Two angles of 180 together stand at one leg and say one thing twice. At the two ends of one base they need equal bases.
  if (g.across) return CONTRADICTS;
  const twice = !!g.ends && g.ends[0] + g.ends[1] === 180, ends = twice ? undefined : g.ends, angles = twice ? [...g.angles, g.ends![0]] : g.angles;
  // Each leg makes one angle and its rest to 180, so there are never three kinds.
  if (angles.filter((one, at) => angles.findIndex((other) => turned(Math.min(one, 180 - one), Math.min(other, 180 - other))) === at).length > 2) return CONTRADICTS;
  let h = g.height ?? (g.area === undefined ? undefined : 2 * g.area / sum) ?? (g.lean === undefined ? undefined : l! * Math.sin(g.lean * rad)), x = g.equal ? gap / 2 : right ? 0 : undefined;
  if (l !== undefined && r !== undefined) { x ??= (gap * gap + l * l - r * r) / (2 * gap); h ??= Math.sqrt(l * l - ((gap * gap + l * l - r * r) / (2 * gap)) ** 2); }
  else if (ends) { h ??= gap / (cot(ends[0]) + cot(ends[1])); x ??= h * cot(ends[0]); }
  else if (x !== undefined && h === undefined) {
    const lean = angles.find((one) => one !== 90), run = gap - x, slanting = g.equal || g.slant ? l ?? r : undefined;
    if (slanting !== undefined) h = Math.sqrt(slanting * slanting - run * run);
    else if (lean !== undefined) h = run * Math.tan(Math.min(lean, 180 - lean) * rad);
    else if (around !== undefined) h = g.equal ? Math.sqrt(around * around / 4 - run * run) : (around * around - gap * gap) / (2 * around);
  }
  if (h === undefined) return UNCHECKED;
  if (!(h > 0) || !Number.isFinite(h)) return CONTRADICTS;
  const high = h, fits = (x: number) => {
    const a = Math.hypot(high, x), b = Math.hypot(high, gap - x), at = [Math.atan2(high, x) / rad, Math.atan2(high, gap - x) / rad], corners = [...at, ...at.map((one) => 180 - one)];
    return ((near(l, a) && near(r, b)) || (near(l, b) && near(r, a))) && near(g.height, high) && near(g.area, sum * high / 2) && near(g.perimeter, sum + a + b)
      && (g.lean === undefined || near(high, l! * Math.sin(g.lean * rad))) && (!g.equal || near(a, b)) && (!right || near(high, a) || near(high, b)) && angles.every((one) => corners.some((corner) => turned(one, corner)))
      && (!ends || (turned(ends[0], at[0]) && turned(ends[1], at[1])) || (turned(ends[0], at[1]) && turned(ends[1], at[0])));
  };
  if (x !== undefined) return fits(x) ? { h, x, verdict: "fits" } : CONTRADICTS;
  // The place of the shorter side is open. Each other given allows a few places; one of them must agree with everything given.
  const foot = (leg: number) => near(leg, high) ? 0 : Math.sqrt(leg * leg - high * high);
  const places = [...[l, r].flatMap((leg) => leg === undefined ? [] : [foot(leg), -foot(leg)]), ...angles.map((one) => high * cot(one)),
    ...(around === undefined ? [] : [gap / 2 + (around / 2) * Math.sqrt(Math.max(0, 1 - 4 * high * high / (around * around - gap * gap)))])];
  return places.length > 0 && !places.some(fits) ? CONTRADICTS : { h, verdict: "fits" };
}
/** Equal parallel sides close only when the two slanted sides are equal and lean the same way. Everything given is compared. */
function level(g: Given, around: number | undefined, near: (value: number | undefined, real: number) => boolean, turned: (value: number, real: number) => boolean): Solved {
  const kinds = [...g.angles, ...(g.ends ?? []), ...(g.right ? [90] : [])].map((one) => Math.min(one, 180 - one)), angle = kinds[0], sine = angle === undefined ? undefined : Math.sin(angle * Math.PI / 180);
  if (kinds.some((one) => !turned(one, angle)) || (g.ends && !turned(g.ends[0] + g.ends[1], 180))) return CONTRADICTS;
  const leg = g.l ?? g.r ?? (around === undefined ? undefined : around / 2), h = g.height ?? (g.area === undefined ? undefined : g.area / g.p!) ?? (leg === undefined || sine === undefined ? undefined : leg * sine);
  if (leg !== undefined && (!near(g.l, leg) || !near(g.r, leg) || (around !== undefined && !near(g.perimeter, 2 * g.p! + 2 * leg)))) return CONTRADICTS;
  if (h === undefined) return UNCHECKED;
  if (!near(g.area, g.p! * h) || (leg !== undefined && leg < h && !near(leg, h))) return CONTRADICTS;
  // An angle is written to the nearest degree, so the leg may be anything that one degree allows.
  if (leg !== undefined && angle !== undefined) { const lean = Math.asin(Math.min(1, h / leg)) * 180 / Math.PI; if (!turned(angle, lean) && !near(h, leg * sine!)) return CONTRADICTS; }
  return { verdict: "fits" };
}
/** The slanted sides, only when the text names them as sides of the shape. Other lengths in the text are not sides. */
function legsOf(text: string, parallel: readonly Length[], sides: readonly Length[], equal: boolean): Length[] {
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
  return second || equal ? [named[0], named[0]] : named;
}
/** Any digit, number word from three up, or unit; and the parts of a trapezoid that a sentence could describe without a number. */
const MEASURED = new RegExp(String.raw`[\p{N}°²]|\b(?:three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|degrees?|square|${UNITS}|legs?|slant\w*|non-parallel|sides?|heights?|altitude|distance|angles?|diagonals?|mid-?segment|median)\b`, "iu");
/**
 * Which questions the given measures settle. A height with both parallel sides gives the area, and four sides give the perimeter,
 * in any wording. Equal legs, right angles and angles count only through the listed phrases, and only when the shape works out.
 */
function settled(text: string, parallel: readonly Length[], legs: readonly Length[], sides: readonly Length[], hasHeight: boolean, facts: Given | null): { area: boolean; perimeter: boolean } {
  // One rule for every topic: a sentence that holds a measure, or names a part we measure, is made of the listed phrases. If not,
  // it could not be compared, so nothing counts as given and an editor reads the question.
  if (OPEN_ENDED.test(text) || !given(text, true)) return { area: false, perimeter: false };
  const four = legs.length === 2, high = hasHeight;
  const shape = facts && solved(facts), two = parallel.length === 2, same = two && parallel[0].value === parallel[1].value;
  return {
    area: high || (two && !same && four) || shape?.h !== undefined,
    perimeter: sides.length === 4 || (two && four) || shape?.x !== undefined || (same && high && !!facts?.right),
  };
}
function trapezoid(text: string, whole = text): Omit<ShapeFault, "text">[] {
  const sides = listAfter(text, "sides?", 4), height = after(text, "(?:height|altitude|(?:perpendicular )?distance between (?:them|the parallel sides))");
  const named = listAfter(text, `(?:parallel sides|bases)${OF}(?: (?:that|which))?`, 2);
  const pair = named.length === 2 ? named : [...after(text, "(?:top|shorter|smaller|upper|first|one)(?: (?:parallel )?(?:side|base))?"), ...after(text, "(?:bottom|longer|larger|lower|second|other)(?: (?:parallel )?(?:side|base))?")];
  const parallel = pair.length === 2 ? pair : [];
  const every = [...text.matchAll(new RegExp(LENGTH.replace(")?(?!", ")(?!"), "gi"))].length, faults: Omit<ShapeFault, "text">[] = [];
  // `facts` is read from the whole text and may settle a question. `beside` passes over sentences without a measure and only finds faults.
  const facts = given(text), beside = facts ?? given(text, true), found = beside && solved(beside), legs = legsOf(text, parallel, sides, !!facts?.equal), rounded = /about|approx|≈|round/i.test(text), all = [...parallel, ...legs, ...height];
  if (legs.length && height.length <= 1 && oneUnit(all)) {
    const [l, r] = legs.map((one) => one.value), h = height[0]?.value, short = h !== undefined && legs.find((leg) => leg.value + slack(leg.value, rounded) < h - slack(h, rounded));
    if (short) faults.push({ code: "trapezoid_cannot_exist", why: `A slanted side of ${short.value} cannot reach a height of ${h}.` });
    else if (parallel.length === 2 && legs.length === 2) {
      const [p, q] = parallel.map((one) => one.value), gap = Math.abs(p - q), room = [p, q, l, r].reduce((sum, value) => sum + slack(value, rounded), 0);
      const fits = h !== undefined ? closes(p, q, l, r, h, rounded) : gap === 0 ? Math.abs(l - r) <= room : l + r + room > gap && Math.abs(l - r) - room < gap;
      if (!fits) faults.push({ code: "trapezoid_cannot_exist", why: `No trapezoid has parallel sides ${p} and ${q} and slanted sides ${l} and ${r}${h === undefined ? "" : ` with height ${h}`}.` });
    }
  }
  const misfit = { code: "trapezoid_cannot_exist", why: "The given measures of the trapezoid do not fit one shape." }, unnamed = sides.length === 4 && parallel.length < 2;
  if (!faults.length && found?.verdict === "contradicts" && !unnamed) faults.push(misfit);
  if (every && !PICTURE.test(whole)) {
    const asked = askedFor(text), enough = settled(text, parallel, legs, sides, height.length > 0, facts), before = faults.length;
    if (asked.area) {
      if (parallel.length < 2) faults.push({ code: "trapezoid_parallel_sides_missing", why: "The area needs the two parallel sides, and the text does not say which they are." });
      if (!enough.area) faults.push({ code: "trapezoid_height_missing", why: "The area needs the height, and the text does not give it or enough to work it out." });
    }
    if (asked.perimeter && !enough.perimeter) faults.push({ code: "trapezoid_side_missing", why: "The perimeter needs all four sides, and the text does not give them or enough to work them out." });
    // Enough by the count is not the same as compared. Nothing passes a question on measures that were not held against each other.
    if ((asked.area || asked.perimeter) && faults.length === before && found?.verdict === "unchecked") faults.push(oneUnit(beside!.units)
      ? { code: "trapezoid_not_checked", why: "The given measures of the trapezoid could not all be compared with each other. An editor needs to check them." }
      : { code: "trapezoid_units_differ", why: "The measures of the trapezoid are in different units, so they could not be compared. Give them all in one unit." });
  }
  if (!faults.some((fault) => fault.code === "trapezoid_cannot_exist") && sides.length === 4 && height.length === 1 && oneUnit([...sides, ...height])) {
    const v = sides.map((one) => one.value), h = height[0].value;
    const fits = [[0, 1, 2, 3], [0, 2, 1, 3], [0, 3, 1, 2], [1, 2, 0, 3], [1, 3, 0, 2], [2, 3, 0, 1]].some(([p, q, l, r]) => closes(v[p], v[q], v[l], v[r], h, rounded));
    if (!fits) faults.push({ code: "trapezoid_cannot_exist", why: `No trapezoid has sides ${v.join(", ")} and height ${h}.` });
  }
  if (unnamed && found?.verdict === "contradicts" && !faults.some((fault) => fault.code === misfit.code)) faults.push(misfit);
  return faults;
}

function rhombus(text: string): Omit<ShapeFault, "text">[] {
  const side = after(text, "sides?"), two = listAfter(text, "diagonals", 2), diagonals = two.length === 2 ? two : after(text, "diagonal");
  if (side.length !== 1 || !diagonals.length || diagonals.length > 2) return [];
  if (!oneUnit([...side, ...diagonals])) {
    const [s, ...rest] = compared([...side, ...diagonals]) ?? [], text = (one: Length) => `${one.value} ${one.unit}`.trim();
    return rest.some((one) => one >= 2 * s) || (rest.length === 2 && rest[0] + rest[1] <= 2 * s) ? [{ code: "rhombus_cannot_exist", why: `No rhombus has side ${text(side[0])} and diagonal${rest.length === 1 ? "" : "s"} ${diagonals.map(text).join(" and ")}.` }] : [];
  }
  const s = side[0].value, [d, e] = diagonals.map((one) => one.value);
  const fits = d < 2 * s && (e === undefined || close(Math.hypot(d, e) / 2, s, /about|approx|≈|round/i.test(text)));
  return fits ? [] : [{ code: "rhombus_cannot_exist", why: `No rhombus has side ${s} and diagonal${e === undefined ? "" : "s"} ${diagonals.map((one) => one.value).join(" and ")}.` }];
}

type Stretch = { shape: string; text: string; name?: string; unclear?: boolean };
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
/** Something is said about the shape itself: a number, a side, a height. "It is next to a square" says nothing about the square. */
const described = (one: Stretch) => MEASURED.test(SHAPES.reduce((text, [, word]) => text.replace(new RegExp(word.source, "gi"), " "), one.text));
/**
 * One stretch of text for each shape, in groups: a new group starts where a sentence names another kind of shape.
 * A question belongs to the shape it names, or else to the last shape that was described; a shape that is only mentioned
 * never takes it. Where more than one described shape is still without a question, nobody can tell: `unclear`.
 */
function stretches(text: string): Stretch[][] {
  const out: Stretch[][] = [], asked = new Set<Stretch>();
  let group: Stretch[] | undefined, waiting = "";
  const kinds = SHAPES.map(([, word]) => word.source).slice(0, 3).join("|");
  const ask = (one: Stretch, sentence: string) => { one.text += ` ${sentence}`; asked.add(one); };
  for (const sentence of text.split(new RegExp(`(?<=[.!?])\\s+(?=[A-Z0-9*(])|,?\\s+(?:and|while|but)\\s+(?=(?:another|(?:a|the)\\s+(?:second|third|other))\\s+(?:[\\w-]+\\s+){0,2}?(?:${kinds}))`))) {
    const wanted = askedFor(sentence), asks = wanted.area || wanted.perimeter, all = out.flat(), known = all.filter(described);
    const named = SHAPES.map(([shape, word]) => ({ shape, word, at: sentence.search(word) })).filter((one) => one.at >= 0).sort((x, y) => x.at - y.at)[0];
    // "Its area is double that of a square with side 1 cm" still speaks about the shape before it.
    const kind = group && named && named.shape !== group[0].shape && /^\W*its\b/i.test(sentence) ? undefined : named, about = kind?.shape ?? group?.[0].shape;
    if (!about) { if (asks) waiting += ` ${sentence}`; continue; }
    if (asks && !kind && known.length) {
      if (/\b(?:each|both|all|every)\b/i.test(sentence)) { for (const one of known) ask(one, sentence); continue; }
      const last = all.at(-1)!, target = known.includes(last) && group === out.at(-1) ? last : known.filter((one) => group!.includes(one)).at(-1) ?? known.at(-1)!;
      if (known.some((one) => one !== target && !asked.has(one)) && known.some((one) => CHECKS[one.shape])) target.unclear = true;
      ask(target, sentence); group = out.find((one) => one.includes(target)); continue;
    }
    if (group?.[0].shape !== about) {
      // "The trapezoid" after a circle goes back to the trapezoid; "a trapezoid", or new sides for it, is a new one.
      const before = out.filter((one) => one[0].shape === about).at(-1), back = before && which(sentence, kind!.word, before).at;
      if (before && back! >= 0 && !(measuresOf(sentence) && measuresOf(before[back!].text))) group = before;
      else {
        const one: Stretch = { shape: about, text: `${sentence}${waiting}`, name: kind && which(sentence, kind.word, []).name }; group = [one]; out.push(group);
        if (asks || waiting) asked.add(one); waiting = "";
        // A question about a circle of which nothing is known, beside a trapezoid with measures.
        if (asks && !CHECKS[about] && !described(one) && known.some((other) => CHECKS[other.shape])) one.unclear = true;
        continue;
      }
    }
    if (ASKS.test(sentence) && /\b(?:of|for) (?:each|both|all|every)\b/i.test(sentence)) { for (const one of group!) ask(one, sentence); continue; }
    const { at, name } = kind ? which(sentence, kind.word, group!) : { at: group!.length - 1, name: undefined };
    if (at < 0) { const one: Stretch = { shape: about, text: sentence, name }; group!.push(one); if (asks) asked.add(one); continue; }
    // "The trapezoid" is the one that was described, not another one that was only mentioned.
    const one = asks && !name && !described(group![at]) ? known.filter((other) => other.shape === about).at(-1) ?? group![at] : group![at];
    if (asks && !CHECKS[about] && !described(one) && known.some((other) => CHECKS[other.shape])) one.unclear = true;
    if (asks) ask(one, sentence); else one.text += ` ${sentence}`;
    one.name ??= name;
  }
  return out;
}
const CHECKS: Readonly<Record<string, (text: string, whole: string) => Omit<ShapeFault, "text">[]>> = { triangle, trapezoid, rhombus };
const UNCLEAR = { code: "shape_question_unclear", why: "The question about area or perimeter does not say clearly which shape it means. Name the shape, and give its measures." };

export function shapeFaultsInText(text: string): ShapeFault[] {
  // A new line goes on with the same task; a numbered line that says more than a question starts another one.
  const parts: string[] = [];
  for (const line of text.split(/\n+|(?<=[.!?:;]\s+)(?=\(?\d{1,2}[.)]\s+[A-Z])/).map((one) => one.trim()).filter(Boolean)) {
    const own = /^\W*\d{1,2}[.)]\s/.test(line), says = line.replace(/^\W*\d{1,2}[.)]\s+/, "").split(/(?<=[.!?])\s+/).some((one) => { const asked = askedFor(one); return !(asked.area || asked.perimeter) || SHAPES.some(([, word]) => word.test(one)); });
    if (!parts.length || (own && says)) parts.push(line); else parts[parts.length - 1] += `${/[.!?:;,]$/.test(parts.at(-1)!) ? "" : "."} ${line}`;
  }
  return parts.flatMap((part) => stretches(part.replace(/[*_`$\\]/g, "").replace(/\s+/g, " ").trim()))
    .flatMap((group) => {
      // "Which one is impossible?" speaks about every shape before it.
      const whole = group.map((one) => one.text).join(" ");
      return NOT_A_CLAIM.test(whole) ? [] : group.flatMap((one) => [...(CHECKS[one.shape]?.(one.text, whole) ?? []), ...(one.unclear ? [UNCLEAR] : [])].map((fault) => ({ ...fault, text: one.text.slice(0, 200) })));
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
