/**
 * The people an agent run is about. The AI provider sees a label ("Student 1") for each; ids, names, codes and emails
 * stay on this side, and go back in when a tool is called or a person reads the answer.
 */
export type AgentPerson = {
  kind: "Student" | "Surname" | "Teacher" | "Email" | "ClassRef" | "SchoolRef";
  /** What a person reads in place of the label. */
  shownAs: string;
  /** What a tool gets where it asks for an id. */
  id?: string;
  /** Exact values, hidden everywhere. */
  known?: string[];
  /** Words a person may type for them in any case, hidden only in what was typed. */
  typed?: string[];
};

/** A pupil as a family may write about them: full name, first name, surnames, school code. */
export function studentPeople(student: { id: string; name?: string | null; code?: string | null }): AgentPerson[] {
  const name = student.name?.trim() ?? "", [first, ...others] = name.split(/\s+/).filter(Boolean);
  return [
    { kind: "Student", id: student.id, shownAs: first ?? "your child", known: [student.id, name], typed: [name, first ?? "", student.code ?? ""] },
    ...others.map((surname): AgentPerson => ({ kind: "Surname", shownAs: surname, typed: [surname] })),
  ];
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LABEL = /\b(Student|Surname|Teacher|Email|ClassRef|SchoolRef) (\d+)\b/gi;

export function labelsFor(people: AgentPerson[]) {
  const byLabel = new Map<string, AgentPerson>(), counts = new Map<string, number>();
  const known = new Map<string, Set<string>>(), typed = new Map<string, Set<string>>();
  const remember = (words: Map<string, Set<string>>, word: string, label: string) => {
    if (word.trim()) words.set(word, (words.get(word) ?? new Set()).add(label));
  };
  const add = (more: AgentPerson[]) => {
    for (const person of more) {
      if ([...byLabel.values()].some((one) => one.kind === person.kind && one.id === person.id && one.shownAs === person.shownAs)) continue;
      const number = (counts.get(person.kind) ?? 0) + 1, label = `${person.kind} ${number}`;
      counts.set(person.kind, number);
      byLabel.set(label.toLowerCase(), person);
      for (const word of person.known ?? []) { remember(known, word, label); remember(typed, word.toLowerCase(), label); }
      for (const word of person.typed ?? []) remember(typed, word.toLowerCase(), label);
    }
  };
  // Longest first, so that a full name is one label. Two children with one first name give "Student 1 or Student 2".
  const replace = (text: string, words: Map<string, Set<string>>, anyCase: boolean) => words.size === 0 ? text : text.replace(
    new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...words.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|")})(?![\\p{L}\\p{N}])`, anyCase ? "giu" : "gu"),
    (word) => [...(words.get(anyCase ? word.toLowerCase() : word) ?? [])].join(" or ") || "Someone",
  );
  const each = (value: unknown, change: (text: string, key: string) => string, key = ""): unknown =>
    typeof value === "string" ? change(value, key)
      : Array.isArray(value) ? value.map((item) => each(item, change, key))
        : value && typeof value === "object" && !(value instanceof Date) ? Object.fromEntries(Object.entries(value).map(([name, item]) => [name, each(item, change, name)]))
          : value;
  const restore = (text: string) => text.replace(LABEL, (label) => byLabel.get(label.toLowerCase())?.shownAs ?? label);
  add(people);
  return {
    add,
    restore,
    /** Text a person typed. */
    hideTyped: (text: string) => replace(text, typed, true),
    /** What a tool returned, or its error. */
    hide: (value: unknown) => each(value, (text) => replace(text, known, false)),
    /** A tool's arguments: the id where an id is asked for, the name in anything a person will read. */
    restoreArgs: (args: unknown) => each(args, (text, key) => (/id$/i.test(key) ? byLabel.get(text.trim().toLowerCase())?.id : undefined) ?? restore(text)),
  };
}
