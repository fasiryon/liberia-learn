import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LabExperienceCard } from "@/components/learner-experience/LabExperienceCard";
import { fromInteractiveLab, isCertifiedStudentLab } from "@/lib/learner-experience/labExperience";
import { labCourseUnits, linkedLabIds } from "@/lib/learner-experience/labCourseUnits";
import { buildLabsTab } from "@/lib/learner-experience/labsTab";
import { getInteractiveLabDefinition } from "@/lib/interactive-labs/v2/registry";

vi.mock("next/navigation", () => ({ usePathname: () => "/student/labs", useRouter: () => ({ push: () => undefined }) }));

type Course = { courseId: string; grade: number; course: string; units: { unit: number; title: string }[] };
const catalog = JSON.parse(fs.readFileSync("curriculum/program/stem-v1/course-catalog.json", "utf8")) as { courses: Course[] };
const lab = (id: string) => fromInteractiveLab(getInteractiveLabDefinition(id)!);
const card = (id: string) => renderToStaticMarkup(<LabExperienceCard lab={lab(id)} session={null} reason={null} />);

describe("the course unit a lab belongs to", () => {
  it("names only real labs and real units, word for word", () => {
    expect(linkedLabIds()).toContain("mount-coffee-hydropower");
    for (const id of linkedLabIds()) {
      expect(getInteractiveLabDefinition(id), id).not.toBeNull();
      for (const link of labCourseUnits(id)) {
        const course = catalog.courses.find((item) => item.courseId === link.courseId);
        expect(course, link.courseId).toBeDefined();
        expect({ grade: course!.grade, course: course!.course }).toEqual({ grade: link.grade, course: link.course });
        expect(course!.units.find((unit) => unit.unit === link.unit)?.title).toBe(link.title);
      }
    }
  });

  it("shows the unit and its grade on the card", () => {
    const html = card("mount-coffee-hydropower");
    expect(html).toContain("Grade 9 Science, unit 5: Energy resources and hydropower");
    expect(html).not.toContain("Grade 8");
  });

  it("says nothing about a unit when the lab has none", () => {
    expect(labCourseUnits("g4-solid-figures")).toEqual([]);
    expect(labCourseUnits("constructor")).toEqual([]);
    expect(card("g4-solid-figures")).not.toContain("unit ");
    expect(card("g4-solid-figures")).toContain("Grade 4");
  });

  it("does not open, list or certify the lab", () => {
    const mountCoffee = lab("mount-coffee-hydropower");
    expect(isCertifiedStudentLab(mountCoffee)).toBe(false);
    const tab = buildLabsTab({ labs: [mountCoffee], sessions: [], pathLinks: [], grade: 9 });
    expect([tab.forYou, tab.assigned, tab.continue, tab.library, tab.completed].flat()).toEqual([]);
  });
});
