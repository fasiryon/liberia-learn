import Link from "next/link";
import { notFound } from "next/navigation";

import { prisma } from "@/lib/db";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { requireMoeActor } from "@/lib/moe/authority";
import { CertificationAssetsClient } from "./CertificationAssetsClient";

export const dynamic = "force-dynamic";

export default async function MoeCertificationPage({ params }: { params: { id: string } }) {
  await requireMoeActor();
  const certification = await prisma.examCertification.findUnique({
    where: { id: params.id },
    select: {
      id: true,
      subject: true,
      grade: true,
      score: true,
      issuedAt: true,
      certCode: true,
      bannerUrl: true,
      videoUrl: true,
      assetGenerationStatus: true,
      exam: { select: { title: true } },
    },
  });

  if (!certification) notFound();

  return <div className="home"><header className="parent-top"><h1>{certification.exam.title}</h1><p>Certificate for Grade {certification.grade}, {subjectLabel(certification.subject)}. Code {certification.certCode}.</p></header>
    <CertificationAssetsClient certificationId={certification.id} bannerUrl={certification.bannerUrl} videoUrl={certification.videoUrl} status={certification.assetGenerationStatus} />
    <Link className="pdv2-action" href="/moe/reports/figures">Back to the figures</Link></div>;
}
