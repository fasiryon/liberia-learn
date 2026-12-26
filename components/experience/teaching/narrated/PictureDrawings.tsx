import { boxValue, fractionFacts, pictureSteps, type Picture, type PictureOf } from "@/lib/learner-experience/teaching/models/narratedPicture";
import type { Fraction } from "@/lib/learner-experience/teaching/models/fractions";

/** What to draw: the sentence being said and how far its movement has gone (0 to 1). The same input always draws the same picture. */
type Moment = Readonly<{ step: number; progress: number }>;
const INK = "#14283b", BLUE = "#8fc3ef", GOLD = "#f2b632", RED = "#b3261e", GREEN = "#1f6b3e", GREY = "#4c6072";

/** 0 before the step, moving during it, 1 after it. `from` and `to` place the movement inside the sentence. */
const during = ({ step, progress }: Moment, at: number, from = 0, to = 1): number => {
  const raw = step < at ? 0 : step > at ? 1 : Math.max(0, Math.min(1, (progress - from) / (to - from)));
  return raw * raw * (3 - 2 * raw);
};
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

function Label({ x, y, children, size = 28, anchor = "middle", color = INK, opacity = 1 }: { x: number; y: number; children: string | number; size?: number; anchor?: "start" | "middle" | "end"; color?: string; opacity?: number }) {
  return opacity <= 0 ? null : <text x={x} y={y} fontSize={size} textAnchor={anchor} fontWeight={700} fill={color} opacity={opacity}>{children}</text>;
}

function FractionLabel({ x, y, value }: { x: number; y: number; value: Fraction }) {
  return <g><Label x={x} y={y - 8} size={32}>{value.numerator}</Label><path d={`M${x - 20} ${y} H${x + 20}`} stroke={INK} strokeWidth={3} /><Label x={x} y={y + 32} size={32}>{value.denominator}</Label></g>;
}

function CompareFractions({ picture, at }: { picture: PictureOf<"COMPARE_FRACTIONS">; at: Moment }) {
  const { left, right } = picture, facts = fractionFacts(picture), X = 74, W = 390, H = 78, piece = W / facts.pieces;
  const cut = during(at, 1), last = pictureSteps(picture).length - 1, answer = during(at, last, 0, 0.5);
  // The bar that needs cutting is counted first, as in the sentences.
  const leftFirst = left.denominator !== facts.pieces;
  const bar = (y: number, f: Fraction, count: number, countStep: number, color: string) => {
    const counted = Math.round(count * during(at, countStep));
    return <g>
      <FractionLabel x={36} y={y + H / 2} value={f} />
      {Array.from({ length: f.denominator }, (_, i) => <rect key={i} x={X + (i * W) / f.denominator} y={y} width={W / f.denominator} height={H} fill={i < f.numerator ? color : "#fff"} stroke={INK} strokeWidth={3} />)}
      {f.denominator !== facts.pieces && Array.from({ length: facts.pieces - 1 }, (_, i) => <path key={i} d={`M${X + (i + 1) * piece} ${y} V${y + H * cut}`} stroke={INK} strokeWidth={1.5} strokeDasharray="5 4" opacity={cut ? 1 : 0} />)}
      {facts.pieces <= 12 && Array.from({ length: counted }, (_, i) => <Label key={i} x={X + (i + 0.5) * piece} y={y + H / 2 + 8} size={22}>{i + 1}</Label>)}
      {counted > 0 && <Label x={514} y={y + H / 2 + 10} size={28}>{`${counted}/${facts.pieces}`}</Label>}
    </g>;
  };
  const low = Math.min(facts.left, facts.right), extra = Math.abs(facts.left - facts.right);
  return <>
    {bar(40, left, facts.left, leftFirst ? 2 : 3, GOLD)}{bar(222, right, facts.right, leftFirst ? 3 : 2, BLUE)}
    {answer > 0 && (extra === 0
      ? <><path d={`M${X + low * piece} 32 V308`} stroke={RED} strokeWidth={5} strokeDasharray="9 6" opacity={answer} /><Label x={X + low * piece - 12} y={182} anchor="end" color={RED} opacity={answer}>same length</Label></>
      : <><rect x={X + low * piece} y={facts.left > facts.right ? 40 : 222} width={extra * piece} height={H} fill="none" stroke={RED} strokeWidth={7} opacity={answer} />
        <Label x={Math.min(430, X + (low + extra / 2) * piece)} y={182} color={RED} opacity={answer}>{`${extra}/${facts.pieces} more`}</Label></>)}
  </>;
}

function Balance({ picture, at }: { picture: PictureOf<"SOLVE_ON_A_BALANCE">; at: Moment }) {
  const { boxes, extra, total } = picture, x = boxValue(picture), rest = total - extra, U = 22, floor = 290;
  const point = during(at, 1, 0, 0.4) * (1 - during(at, 2, 0, 0.3)), away = during(at, 2, 0.15, 0.9), share = during(at, 4), open = during(at, 5, 0, 0.6);
  const boxX = (pan: number, i: number) => pan - (boxes * 78) / 2 + i * 78 + 5;
  const cell = (i: number, columns: number, left: number) => ({ x: left + (i % columns) * U, y: floor - U * (1 + Math.floor(i / columns)) });
  const unit = (key: string, px: number, py: number, fill: string, opacity = 1) => <rect key={key} x={px} y={py} width={U} height={U} rx={3} fill={fill} stroke={INK} strokeWidth={1.5} opacity={opacity} />;
  const LEFT = 140, RIGHT = 420;
  return <>
    <path d="M280 326 L250 368 H310 Z" fill={GREY} /><path d="M70 326 H490" stroke={GREY} strokeWidth={9} strokeLinecap="round" />
    {[LEFT, RIGHT].map((pan) => <g key={pan}><path d={`M${pan} 326 V${floor + 6}`} stroke={GREY} strokeWidth={7} /><rect x={pan - 126} y={floor} width={252} height={10} rx={4} fill={GREY} /></g>)}
    {Array.from({ length: boxes }, (_, i) => <g key={i}>
      {open > 0 && Array.from({ length: x }, (_unused, n) => { const p = cell(n, 3, boxX(LEFT, i) + 1); return unit(`in${n}`, p.x, p.y, GOLD, open); })}
      <rect x={boxX(LEFT, i)} y={floor - 72} width={68} height={72} rx={6} fill={GOLD} fillOpacity={1 - open} stroke={point ? RED : INK} strokeWidth={point ? 6 : 3} />
      <Label x={boxX(LEFT, i) + 34} y={floor - 24} size={38} opacity={1 - open}>x</Label>
    </g>)}
    {/* The extra ones sit apart from the boxes, and the same number leaves each side. */}
    {away < 1 && Array.from({ length: extra }, (_, i) => unit(`l${i}`, LEFT - (extra * U) / 2 + i * U, floor - 104 - away * 90, "#cfe6d8", 1 - away))}
    {Array.from({ length: total }, (_, i) => {
      const packed = cell(i, 8, RIGHT - 4 * U);
      if (i >= rest) return away < 1 ? unit(`r${i}`, packed.x, packed.y - away * 90, "#cfe6d8", 1 - away) : null;
      const shared = cell(i % x, 3, boxX(RIGHT, Math.floor(i / x)) + 1);
      return unit(`r${i}`, mix(packed.x, shared.x, share), mix(packed.y, shared.y, share), BLUE);
    })}
    {at.step < 2 && <Label x={RIGHT} y={176} size={30}>{total}</Label>}
    {away > 0 && at.step === 2 && <><Label x={LEFT} y={86} color={RED}>{`take away ${extra}`}</Label><Label x={RIGHT} y={86} color={RED}>{`take away ${extra}`}</Label></>}
    {at.step === 3 && <Label x={RIGHT} y={176} size={30}>{rest}</Label>}
    {share > 0 && <Label x={RIGHT} y={176} size={26} opacity={share}>{`${boxes} equal groups`}</Label>}
    {open > 0 && <Label x={LEFT} y={176} size={26} color={GREEN} opacity={open}>{`${x} in each box`}</Label>}
  </>;
}

function Leaf({ at }: { at: Moment }) {
  const sun = during(at, 1, 0.1, 0.8), air = during(at, 2), water = during(at, 3), sugar = during(at, 4, 0.55, 1), oxygen = during(at, 5, 0, 0.8), ring = at.step === 2 || at.step === 5 ? 1 : 0;
  const holes = [[442, 212], [396, 226], [350, 229]], cells = Array.from({ length: 12 }, (_, i) => [250 + (i % 6) * 42, i < 6 ? 122 : 176]);
  const goingIn = 1 - during(at, 4, 0.05, 0.55);
  return <>
    <rect width={560} height={380} fill="#eaf5fd" /><rect y={318} width={560} height={62} fill="#c9a37c" />
    <circle cx={52} cy={54} r={34} fill={GOLD} stroke="#8a6206" strokeWidth={2} />
    <path d="M176 172 V332 M176 328 L146 364 M176 330 V372 M176 328 L208 362" stroke="#2c7a4b" strokeWidth={10} fill="none" strokeLinecap="round" />
    <path d="M176 172 C240 62 430 62 540 156 C440 240 250 252 176 172Z" fill="#9ed3aa" stroke="#2c7a4b" strokeWidth={4} />
    {cells.map(([x, y], i) => <ellipse key={i} cx={x} cy={y} rx={9} ry={6} fill="#2c7a4b" opacity={0.35 + 0.65 * sun} />)}
    {sun > 0 && [[250, 118], [306, 98], [362, 90]].map(([x, y], i) => <path key={i} d={`M88 62 L${mix(88, x, sun)} ${mix(62, y, sun)}`} stroke="#c48a0c" strokeWidth={6} strokeDasharray="13 8" />)}
    <Label x={96} y={40} anchor="start" size={26} opacity={sun}>sunlight</Label>
    {holes.map(([x, y], i) => <g key={i}><ellipse cx={x} cy={y} rx={10} ry={5} fill={INK} />{ring > 0 && <circle cx={x} cy={y} r={17} fill="none" stroke={RED} strokeWidth={4} />}</g>)}
    {air > 0 && goingIn > 0 && Array.from({ length: 6 }, (_, i) => {
      const [hx, hy] = holes[i % 3], k = Math.max(0, Math.min(1, air * 1.6 - i * 0.12)), a = Math.min(1, k / 0.7), b = Math.max(0, (k - 0.7) / 0.3);
      return <circle key={i} cx={mix(mix(530 - (i % 3) * 34, hx, a), hx - 14 + (i % 2) * 28, b)} cy={mix(mix(300 - Math.floor(i / 3) * 28, hy, a), 150, b)} r={8} fill="#5b6773" stroke="#fff" strokeWidth={2} opacity={goingIn} />;
    })}
    <Label x={548} y={300} anchor="end" size={26} opacity={at.step < 5 ? air : 0}>carbon dioxide in</Label>
    {water > 0 && goingIn > 0 && Array.from({ length: 6 }, (_, i) => {
      const k = Math.max(0, Math.min(1, water * 1.8 - i * 0.15)), a = Math.min(1, k / 0.6), b = Math.max(0, (k - 0.6) / 0.4);
      return k > 0 && <circle key={i} cx={mix(176, 236 + i * 24, b)} cy={mix(mix(366, 172, a), 150, b)} r={8} fill="#1d5fa8" stroke="#fff" strokeWidth={2} opacity={goingIn} />;
    })}
    <Label x={226} y={358} anchor="start" size={26} opacity={water}>water from the soil</Label>
    {sugar > 0 && <><polygon points={Array.from({ length: 6 }, (_, i) => `${268 + 26 * sugar * Math.cos((i * Math.PI) / 3)},${150 + 26 * sugar * Math.sin((i * Math.PI) / 3)}`).join(" ")} fill={GOLD} stroke={INK} strokeWidth={3} /><Label x={304} y={159} anchor="start" size={26} opacity={sugar}>glucose</Label></>}
    {oxygen > 0 && Array.from({ length: 6 }, (_, i) => {
      const [hx, hy] = holes[i % 3], k = Math.max(0, Math.min(1, oxygen * 1.6 - i * 0.1));
      return k > 0 && <circle key={i} cx={mix(hx, hx + 34 + (i % 3) * 20, k)} cy={mix(hy, 274 - Math.floor(i / 3) * 24, k)} r={8} fill="#fff" stroke="#1d5fa8" strokeWidth={4} />;
    })}
    <Label x={548} y={308} anchor="end" size={26} opacity={oxygen}>oxygen out</Label>
    {at.step === 5 && <Label x={322} y={262} anchor="end" size={24} color={RED}>stomata</Label>}
  </>;
}

/** Four hydrogen and two oxygen atoms: where each one is before, when apart, and in the two water molecules. */
const ATOMS = [
  { of: "H", at: [[84, 96], [70, 60], [166, 152]] }, { of: "H", at: [[134, 96], [196, 66], [234, 152]] },
  { of: "H", at: [[84, 236], [70, 280], [346, 152]] }, { of: "H", at: [[134, 236], [196, 276], [414, 152]] },
  { of: "O", at: [[330, 166], [310, 90], [200, 120]] }, { of: "O", at: [[394, 166], [430, 250], [380, 120]] },
] as const;

function Atoms({ at }: { at: Moment }) {
  const apart = during(at, 2), joined = during(at, 3), counting = at.step === 1 || at.step === 4 ? at.progress : 0;
  const place = (points: readonly (readonly number[])[]) => [0, 1].map((n) => mix(mix(points[0][n], points[1][n], apart), points[2][n], joined));
  const spot = ATOMS.map((atom) => place(atom.at)), before = 1 - apart, after = Math.max(0, joined * 2 - 1);
  const bond = (a: number, b: number, opacity: number) => opacity > 0 && <path key={`${a}-${b}`} d={`M${spot[a][0]} ${spot[a][1]} L${spot[b][0]} ${spot[b][1]}`} stroke={GREY} strokeWidth={9} opacity={opacity} />;
  // Hydrogen is counted first, then oxygen, as in the sentence.
  const seen = Math.ceil(counting * 6);
  return <>
    {bond(0, 1, before)}{bond(2, 3, before)}{bond(4, 5, before)}{bond(4, 0, after)}{bond(4, 1, after)}{bond(5, 2, after)}{bond(5, 3, after)}
    {ATOMS.map((atom, i) => { const oxygen = atom.of === "O", [x, y] = spot[i], number = oxygen ? i - 3 : i + 1; return <g key={i}>
      <circle cx={x} cy={y} r={oxygen ? 33 : 23} fill={oxygen ? "#f3b2ab" : "#fff"} stroke={INK} strokeWidth={3} /><Label x={x} y={y + 9} size={26}>{atom.of}</Label>
      {i < seen && <><circle cx={x + (oxygen ? 26 : 19)} cy={y - (oxygen ? 26 : 19)} r={14} fill={INK} /><Label x={x + (oxygen ? 26 : 19)} y={y - (oxygen ? 19 : 12)} size={20} color="#fff">{number}</Label></>}
    </g>; })}
    {at.step < 2 && <><Label x={110} y={322} size={26}>hydrogen</Label><Label x={362} y={322} size={26}>oxygen</Label></>}
    {after > 0 && <><Label x={200} y={222} size={26} opacity={after}>water</Label><Label x={380} y={222} size={26} opacity={after}>water</Label></>}
    {counting > 0 && <Label x={280} y={364} size={26}>{`H: ${Math.min(4, seen)}   O: ${Math.max(0, seen - 4)}`}</Label>}
  </>;
}

export function PictureDrawing({ picture, step, progress, label }: Moment & { picture: Picture; label: string }) {
  const at = { step, progress };
  return <svg viewBox="0 0 560 380" role="img" aria-label={label} className="ll9-svg">
    {picture.kind === "COMPARE_FRACTIONS" && <CompareFractions picture={picture} at={at} />}
    {picture.kind === "SOLVE_ON_A_BALANCE" && <Balance picture={picture} at={at} />}
    {picture.kind === "PHOTOSYNTHESIS" && <Leaf at={at} />}
    {picture.kind === "ATOMS_REARRANGE" && <Atoms at={at} />}
  </svg>;
}
