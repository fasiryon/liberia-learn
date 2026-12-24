import { notFound, redirect } from "next/navigation";
import { DistrictPortalDenied, loadDistrictSummary, requireDistrictPortalUser } from "@/lib/district/portal";

export const dynamic = "force-dynamic";

/**
 * CoS-F-DA1 (Atlas design 12-17): the district admin portal. Read-only aggregates for the schools in the one district
 * granted by a governed assignment. No individual records, national view or writes.
 */
export default async function DistrictPortalPage() {
  let ctx;
  try {
    ctx = await requireDistrictPortalUser();
  } catch (err: any) {
    if (err?.status === 404) notFound();
    if (err?.status === 401) redirect("/login?next=%2Fdistrict");
    if (err instanceof DistrictPortalDenied || err?.status === 403) return <AccessDenied />;
    throw err; // 503 (verification unavailable) and anything else go to the error boundary, never to content
  }

  let summary;
  try {
    summary = await loadDistrictSummary(ctx);
  } catch (err) {
    if (err instanceof DistrictPortalDenied) return <AccessDenied />;
    throw err;
  }

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8" data-testid="district-portal">
      <header>
        <h1 className="text-2xl font-bold">{summary.districtName}</h1>
        <p className="text-sm text-[var(--ll-text-muted)]">District portal · {summary.region} · read-only summary</p>
      </header>

      <section aria-label="District totals" className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat label="Schools" value={summary.totals.schools} />
        <Stat label="Students" value={summary.totals.students} />
        <Stat label="Teachers" value={summary.totals.teachers} />
      </section>

      <section aria-labelledby="district-schools">
        <h2 id="district-schools" className="mb-2 text-lg font-semibold">Schools in this district</h2>
        {summary.schools.length === 0 ? (
          <p className="text-sm text-[var(--ll-text-muted)]">No active schools are registered in this district yet.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--ll-border)]">
                <th scope="col" className="py-2">School</th>
                <th scope="col" className="py-2 text-right">Students</th>
                <th scope="col" className="py-2 text-right">Teachers</th>
              </tr>
            </thead>
            <tbody>
              {summary.schools.map((school) => (
                <tr key={school.name} className="border-b border-[var(--ll-border)]">
                  <td className="py-2">{school.name}</td>
                  <td className="py-2 text-right">{school.students}</td>
                  <td className="py-2 text-right">{school.teachers}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-[var(--ll-border)] p-4">
      <p className="text-sm text-[var(--ll-text-muted)]">{label}</p>
      <p className="text-2xl font-bold">{value}</p>
    </div>
  );
}

function AccessDenied() {
  return (
    <main className="mx-auto max-w-xl px-4 py-16" data-testid="district-access-denied">
      <h1 className="text-xl font-bold">District portal access is not available</h1>
      <p className="mt-2 text-sm text-[var(--ll-text-muted)]">
        Your account does not currently hold an approved district assignment. If you believe this is wrong, contact your
        LiberiaLearn administrator.
      </p>
    </main>
  );
}
