/** One piece of handed-in work on the Marking page. Assignments and homework keep their own stores and mark routes. */
export type MarkingRow = {
  key: string; kind: "assignment" | "homework"; id: string; workId: string; title: string;
  classId: string; className: string; subject: string; pupil: string; handedInAt: string; late: boolean;
  /** The name of this exact work. It goes back with the mark, so the mark is saved only for it. */
  seenWork: string;
  /** The page of the whole homework, for its own teacher. */
  href: string | null;
  instructions: string; answers: { question: string | null; answer: string }[];
  /** The answers are stored in a form this page cannot show. That is not the same as no answer. */
  unreadable: boolean;
  /** What the pupil did in the labs of the same lesson. */
  labRuns?: LabRun[];
  /** Assignment.points, or 100 for homework. */
  points: number;
  /** The teacher's mark. Never the software's. */
  mark: number | null; comment: string;
  /** What is stored now, so a save on an old page is refused. */
  saved: { score: number | null; revision?: string | null };
  /** The software's idea. mark is null when it may only be a placeholder. */
  suggestion: { percent: number; mark: number | null; reason: string | null; comment: string | null } | null;
};

/** What the pupil did in one lab of the homework's own lesson. For reading only: a lab never gives points. */
export type LabRun = {
  title: string;
  state: "not_started" | "started" | "finished" | "unreadable";
  lastWorkedAt: string | null;
  /** `before`: not done now, but done before the pupil started the lab again. */
  checks: { prompt: string; done: boolean; before?: true }[];
  wrongTries: number;
  /** The work was done in a version of the lab that has since been replaced. */
  earlierVersion?: true;
};
