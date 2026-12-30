import { redirect } from "next/navigation";

/** Quizzes by text message are hidden for the pilot. Old links open the assignments. */
export default function AssignmentDetailPage() {
  redirect("/teacher/assignments");
}
