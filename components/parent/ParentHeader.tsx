"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { CHILD_COOKIE } from "@/lib/guardian/parentNavigation";

type Person = { id: string; name: string; first: string; grade: number | null; school: string | null };

/** The page's title and, for a parent with more than one child, whose page it is. The choice stays from page to page. */
export function ParentHeader({ title, family, child }: { title: string; family: readonly Person[]; child: Person }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const choose = (id: string) => { document.cookie = `${CHILD_COOKIE}=${encodeURIComponent(id)}; path=/guardian; max-age=31536000; samesite=lax`; start(() => router.refresh()); };
  const shared = (person: Person) => family.filter((other) => other.first === person.first).length > 1;
  return <header className="parent-top"><h1>{title}</h1>
    <p>{[child.grade !== null && `Grade ${child.grade}`, child.school].filter(Boolean).join(" · ")}</p>
    {family.length > 1 && <div className="parent-kids" role="group" aria-label="Your children" aria-busy={busy}>{family.map((person) => <button key={person.id} type="button" aria-pressed={person.id === child.id} disabled={busy} onClick={() => choose(person.id)}>
      <span aria-hidden="true">{person.name.split(/\s+/).map((word) => word[0]).slice(0, 2).join("")}</span>{shared(person) ? person.name : person.first}</button>)}</div>}
  </header>;
}
