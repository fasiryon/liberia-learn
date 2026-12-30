/**
 * One ordered list of learning moments for a legacy lesson body. Read, Slides and Listen all show this same list, so
 * they share one position. Every word is the lesson's own, in its own order: this decides only where one moment ends
 * and the next begins. It never cuts a label from its text, a lead-in from its list or an equation from its explanation.
 */
import type { SceneType } from "./types";
import { parseLessonBlocks, plainText, sectionAudience, sectionRole, splitLessonSections, type LessonBlock, type SectionAudience, type SectionRole } from "./lessonText";

export type LessonMoment = Readonly<{
  id: string; title: string; blocks: LessonBlock[]; role: SectionRole; audience: SectionAudience;
  /** The authored section this moment belongs to, when the section needed more than one. */
  section?: string; part?: Readonly<{ at: number; of: number }>;
}>;

/** Words on one screen. A longer section continues on the next one, at a place where the meaning allows it. */
const MOST_WORDS = 170;
const words = (blocks: readonly LessonBlock[]) => plainText(blocks).split(/\s+/).filter(Boolean).length;
const bare = (text: string) => text.replace(/\*\*|__|`/g, "").trim();

const KNOWN_LABEL = /^((?:worked |guided |independent )?(?:example|practice|exercise|problem|question|activity|solution|answer|summary|recap|definition|formula|rule|remember|key idea|objective|think|discuss|try it|your turn|check your understanding|question for understanding|real[- ](?:life|world)(?: example| connection)?)s?(?:\s+\d+)?)\s*:\s*(.*)$/is;
/** "For example:" and "so:" lead into the next words; they are not names of anything. */
const LEAD_IN = /^(for example|such as|so|then|that is|therefore|this means|because|and|or|we (?:get|have|write))$/i;

/** The label a paragraph opens with, and the rest. A whole bold line is a label with nothing after it. */
function labelOf(text: string): { label: string; rest: string } | null {
  const bold = /^(?:\*\*|__)([^*_]{2,70}?)\s*(:?)\s*(?:\*\*|__)\s*(:?)\s*(.*)$/s.exec(text.trim());
  if (bold && bold[1].split(/\s+/).length <= 9 && (bold[2] || bold[3] || !bold[4]) && !/[.!]$/.test(bold[1])) return { label: bold[1].trim(), rest: bold[4].trim() };
  const plain = bare(text), known = KNOWN_LABEL.exec(plain);
  if (known) return { label: known[1], rest: text.slice(text.indexOf(":") + 1).replace(/^\s*(?:\*\*|__)?\s*/, "").trim() };
  if (plain.endsWith(":") && plain.split(/\s+/).length <= 6 && !LEAD_IN.test(plain.slice(0, -1)) && /^[A-Z0-9]/.test(plain)) return { label: plain.slice(0, -1).trim(), rest: "" };
  return null;
}

/** The same words with their structure made plain: labels become headings, steps become one numbered list. */
export function tidyBlocks(blocks: readonly LessonBlock[]): LessonBlock[] {
  const out: LessonBlock[] = [];
  for (const block of blocks) {
    const last = out[out.length - 1];
    if (block.kind === "list" && block.ordered && last?.kind === "list" && last.ordered && (block.start ?? 1) === (last.start ?? 1) + last.items.length) { last.items.push(...block.items); continue; }
    if (block.kind !== "paragraph") { out.push(block.kind === "list" ? { ...block, items: [...block.items] } : block); continue; }
    const step = /^(?:\*\*)?step\s+(\d+)\s*[:.)]?(?:\*\*)?\s*[:.)]?\s*(.+)$/is.exec(block.text);
    if (step) {
      const number = Number(step[1]);
      if (last?.kind === "list" && last.ordered && number === (last.start ?? 1) + last.items.length) last.items.push(step[2]);
      else out.push({ kind: "list", ordered: true, items: [step[2]], ...(number > 1 ? { start: number } : {}) });
      continue;
    }
    const labelled = labelOf(block.text);
    if (!labelled) { out.push(block); continue; }
    out.push({ kind: "heading", level: 3, text: labelled.label });
    if (labelled.rest) out.push({ kind: "paragraph", text: labelled.rest });
  }
  // A heading with nothing under it tells the pupil nothing.
  return out.filter((block, index) => block.kind !== "heading" || block.level === 2 || (out[index + 1] !== undefined && out[index + 1].kind !== "heading"));
}

/** Mostly signs and numbers, such as "A = l × w = 50 m²": it belongs to the words before it. */
export function isEquation(block: LessonBlock): boolean {
  if (block.kind !== "paragraph" || block.text.length > 90) return false;
  if (/^\$\$[\s\S]+\$\$$|^\\\[[\s\S]+\\\]$/.test(block.text.trim())) return true;
  const text = bare(block.text);
  return /=/.test(text) && (text.match(/[a-z]{4,}/gi) ?? []).length <= 2;
}

/** Groups that stay on one screen: a heading with its text, a lead-in with its list, words with their equation or table. */
function atoms(blocks: readonly LessonBlock[]): LessonBlock[][] {
  const groups: LessonBlock[][] = [];
  for (const block of blocks) {
    const group = groups[groups.length - 1], last = group?.[group.length - 1];
    const joins = last && (last.kind === "heading" || (last.kind === "paragraph" && /:\s*$/.test(bare(last.text))) || isEquation(block)
      || ((block.kind === "table" || block.kind === "image" || block.kind === "list") && last.kind === "paragraph"));
    if (joins) group.push(block); else groups.push([block]);
  }
  return groups;
}

function inScreens(blocks: readonly LessonBlock[]): LessonBlock[][] {
  const screens: LessonBlock[][] = [];
  for (const group of atoms(blocks)) {
    const current = screens[screens.length - 1], size = current ? words(current) : 0;
    const ownSubject = group[0].kind === "heading" && size >= 60;
    if (!current || size + words(group) > MOST_WORDS || ownSubject) screens.push([...group]); else current.push(...group);
  }
  // A last screen of a few words belongs with the one before it.
  const tail = screens[screens.length - 1];
  if (screens.length > 1 && words(tail) < 25 && tail[0].kind !== "heading") { screens.pop(); screens[screens.length - 1].push(...tail); }
  return screens;
}

/** The names of a lesson's fixed pages. A section with the same name would share its place, and Next would stand still. */
const FIXED_PAGE = /^(?:overview|lesson-video|lesson-text|code-exercises|ai-literacy|lab-activity|simulations|activities|hand-in|lesson-quiz|finish|question-\d+|problem-.+)$/;
const ownName = (id: string) => (FIXED_PAGE.test(id) ? `text--${id}` : id);

export function lessonMoments(markdown: string, title: string, takeaway?: string | null): LessonMoment[] {
  let blocks = parseLessonBlocks(markdown);
  // Only third-level headings: they are this lesson's sections.
  if (!blocks.some((block) => block.kind === "heading" && block.level === 2)) blocks = blocks.map((block) => (block.kind === "heading" ? { ...block, level: 2 } : block));
  // A first heading that only repeats the lesson's title is not a section.
  if (blocks[0]?.kind === "heading" && bare(blocks[0].text).toLowerCase() === title.trim().toLowerCase()) blocks = blocks.slice(1);
  const moments = splitLessonSections(blocks, title).flatMap((section, position): LessonMoment[] => {
    const screens = inScreens(tidyBlocks(section.blocks)), role = sectionRole(section.title, position), audience = sectionAudience(section.title);
    return screens.map((screen, index) => {
      const head = screen[0], named = index > 0 && head.kind === "heading";
      const name = named ? head.text : section.title;
      return {
        id: index ? `${section.id}--${index + 1}` : ownName(section.id), title: name, blocks: named ? screen.slice(1) : screen, audience,
        role: named && sectionRole(name, 1) !== "LEARN" ? sectionRole(name, 1) : index && role === "INTRODUCTION" ? "LEARN" : role,
        ...(screens.length > 1 ? { section: section.title, part: { at: index + 1, of: screens.length } } : {}),
      };
    });
  });
  const summary = takeaway?.trim();
  if (summary && !moments.some((moment) => moment.role === "REVIEW")) {
    moments.push({ id: "key-takeaways", title: "Key takeaways", blocks: tidyBlocks(parseLessonBlocks(summary)), role: "REVIEW", audience: "LEARNER" });
  }
  return moments;
}

/** The four stages every lesson goes through, in this order. */
export type LessonStage = "DISCOVER" | "LEARN" | "PRACTICE" | "SHOW";
export const STAGE_LABEL: Record<LessonStage, string> = { DISCOVER: "Discover", LEARN: "Learn", PRACTICE: "Practice", SHOW: "Show what you know" };

/**
 * The stage of each moment, never changing the authored order: what opens the lesson is Discover, and only the
 * exercises after the last piece of teaching are Practice. Parts written for a teacher or family are kept apart.
 */
export function stagedMoments(moments: readonly LessonMoment[]): { steps: (LessonMoment & { stage: LessonStage })[]; notes: LessonMoment[] } {
  const own = moments.filter((moment) => moment.audience === "LEARNER"), notes = own.length ? moments.filter((moment) => moment.audience !== "LEARNER") : [];
  const list = own.length ? own : [...moments];
  let opening = 0;
  while (list.length > 1 && opening < list.length - 1 && list[opening].role === "INTRODUCTION") opening += 1;
  let teaching = list.length - 1;
  while (teaching >= opening && list[teaching].role !== "LEARN" && list[teaching].role !== "EXAMPLE") teaching -= 1;
  const practice = list.findIndex((moment, index) => index > teaching && index >= opening && moment.role === "PRACTICE");
  return { notes, steps: list.map((moment, index) => ({ ...moment, stage: index < opening ? "DISCOVER" : practice >= 0 && index >= practice ? "PRACTICE" : "LEARN" })) };
}

/**
 * The same four stages for a lesson made of scenes (Content Factory). The authored order never changes: what opens the
 * lesson is Discover, the exercises after the last piece of teaching are Practice, and the closing questions are Show.
 */
export function sceneStages(types: readonly SceneType[]): LessonStage[] {
  const opens = new Set<SceneType>(["INTRO", "OBJECTIVE", "REVIEW", "CHECK_UNDERSTANDING"]), teaches = new Set<SceneType>(["EXPLANATION", "MEDIA", "INTERACTIVE_DIAGRAM", "GUIDED_EXAMPLE"]);
  let opening = 0, show = types.length;
  while (opening < types.length && opens.has(types[opening])) opening += 1;
  while (show > opening && types[show - 1] === "MASTERY_CHECK") show -= 1;
  let teaching = show - 1;
  while (teaching >= opening && !teaches.has(types[teaching])) teaching -= 1;
  return types.map((_, index) => (index >= show ? "SHOW" : index < opening ? "DISCOVER" : index <= teaching ? "LEARN" : "PRACTICE"));
}

/** Pictures are stored by paragraph number of the lesson text. A marker carries each one to the moment that holds that paragraph. */
const PICTURE = /^\[\[ll-picture-(\d+)\]\]$/;
export function markPictures(markdown: string, positions: readonly (number | string)[]): string {
  const placed = positions.flatMap((position, index) => (typeof position === "number" ? [{ position, index }] : []));
  if (!placed.length) return markdown;
  const paragraphs = markdown.split(/\n{2,}/);
  return paragraphs.map((text, at) => [text, ...placed.filter(({ position }) => Math.max(0, Math.min(position, paragraphs.length - 1)) === at).map(({ index }) => `[[ll-picture-${index}]]`)].join("\n\n")).join("\n\n");
}
export function takePictures<M extends LessonMoment>(moments: readonly M[]): { moments: M[]; pictures: Map<string, number[]> } {
  const pictures = new Map<string, number[]>();
  const kept = moments.map((moment) => {
    const found: number[] = [];
    const blocks = moment.blocks.filter((block) => {
      const match = block.kind === "paragraph" ? PICTURE.exec(block.text.trim()) : null;
      if (match) found.push(Number(match[1]));
      return !match;
    });
    if (!found.length) return moment;
    pictures.set(moment.id, found);
    return { ...moment, blocks };
  });
  return { moments: kept, pictures };
}
