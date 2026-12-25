import type { AgentPerson } from "@/lib/agents/people";

/** What the morning brief agent is asked, and who it is about. The provider sees a label for the teacher, not the id. */
export function morningBriefRequest(teacherUserId: string, briefDate: string): { instruction: string; people: AgentPerson[] } {
  return {
    instruction: [
      "Generate today's morning brief for this teacher.",
      `teacherUserId: ${teacherUserId}`,
      `briefDate: ${briefDate}`,
      "Your first tool call must be exactly \"morningbrief.getTeacherSignals\" with this teacherUserId.",
    ].join("\n"),
    people: [{ kind: "Teacher", id: teacherUserId, shownAs: "the teacher", known: [teacherUserId] }],
  };
}
