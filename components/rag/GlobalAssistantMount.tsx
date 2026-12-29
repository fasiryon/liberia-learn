import { getOptionalUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isAiHelperOpen } from "@/lib/ai/helperOpen";
import { getAssistantRoleConfig } from "@/lib/ai/rag/assistantAccess";
import GlobalAssistantShell from "@/components/rag/GlobalAssistantShell";

type LearningContext = {
  grade: number | null;
  subjects: string[];
};

async function getUserLearningContext(
  userId: string,
  role: string
): Promise<LearningContext> {
  if (role === "STUDENT") {
    const student = await prisma.student.findUnique({
      where: { userId },
      select: {
        currentGrade: true,
        enrollments: {
          select: {
            Class: {
              select: {
                subject: true,
              },
            },
          },
        },
      },
    });

    return {
      grade: student?.currentGrade ?? null,
      subjects: Array.from(
        new Set(
          (student?.enrollments ?? [])
            .map((enrollment) => String(enrollment.Class.subject))
            .filter(Boolean)
        )
      ).sort(),
    };
  }

  return {
    grade: null,
    subjects: [] as string[],
  };
}

type Props = {
  positionClassName?: string;
};

export default async function GlobalAssistantMount({ positionClassName }: Props) {
  if (!(await isAiHelperOpen())) {
    return null;
  }

  const user = await getOptionalUser();
  // Families have no lesson source of their own yet, so the box would never answer them.
  if (!user || user.role === "GUARDIAN") {
    return null;
  }

  const roleConfig = getAssistantRoleConfig(user.role);
  if (!roleConfig) {
    return null;
  }

  const learningContext = await getUserLearningContext(user.id, user.role);

  return (
    <GlobalAssistantShell
      roleConfig={roleConfig}
      initialGrade={learningContext.grade}
      suggestedSubjects={learningContext.subjects}
      positionClassName={positionClassName}
      contextStorageKey="liberialearn:assistant-context"
    />
  );
}
