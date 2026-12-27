"use client";

import { useEffect, useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import WhatsAppShareButton from "@/components/student/WhatsAppShareButton";
import "./StudentHome.css";
import "./StudentPages.css";

type CertificateRecord = {
  id: string;
  type: "LESSON" | "SUBJECT";
  referenceId: string;
  title: string;
  subject: string;
  awardedAt: string;
  certificateCode: string;
  studentName: string;
  canvaUrl: string | null;
};

function labelForType(type: CertificateRecord["type"]) {
  return type === "LESSON" ? "Lesson Certificate" : "Subject Certificate";
}

function subjectLabel(subject: string) {
  return subject.replace(/_/g, " ");
}

export default function StudentCertificatesClient() {
  const [certificates, setCertificates] = useState<CertificateRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/student/certificates", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(data?.error ?? "Failed to load certificates.");
        }

        setCertificates(Array.isArray(data?.certificates) ? data.certificates : []);
      })
      .catch((loadError: Error) => setError(loadError.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <main className="home" aria-labelledby="certificates-heading">
      <header className="home-top print:hidden"><h1 id="certificates-heading" data-tour="certificates-list">My Certificates</h1><InteractiveButton href="/student/progress">My progress</InteractiveButton></header>
      {loading ? <p className="home-panel" role="status">Loading certificates…</p>
        : error ? <p className="home-panel home-late" role="alert">{error}</p>
        : certificates.length === 0 ? <p className="home-panel">Your earned certificates appear here automatically when you complete 80% of a subject.</p>
        : <ul className="pages-cards">{certificates.map((certificate) => <li key={certificate.id} className="pages-certificate">
          <p><b>LiberiaLearn</b></p><h2>Certificate of Achievement</h2>
          <p>This certifies that</p><p className="pages-holder">{certificate.studentName}</p><p>has successfully completed</p>
          <h3>{certificate.title}</h3><small>{subjectLabel(certificate.subject)}, {labelForType(certificate.type)}</small>
          <dl className="pages-facts">
            <div><dt>Date Awarded</dt><dd>{new Date(certificate.awardedAt).toLocaleDateString("en-LR", { year: "numeric", month: "long", day: "numeric" })}</dd></div>
            <div><dt>Verification Code</dt><dd>{certificate.certificateCode}</dd></div>
          </dl>
          {!certificate.canvaUrl && <small>Verify at liberialearn.vercel.app/verify/{certificate.certificateCode}</small>}
          <div className="pages-links print:hidden">
            {certificate.canvaUrl ? <a className="pdv2-action pdv2-action-primary" href={certificate.canvaUrl} target="_blank" rel="noopener noreferrer">View Official Certificate</a>
              : <InteractiveButton onClick={() => window.print()}>Print Certificate</InteractiveButton>}
            <WhatsAppShareButton certificateId={certificate.id} />
          </div>
        </li>)}</ul>}
    </main>
  );
}
