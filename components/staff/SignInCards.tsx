"use client";

import { useEffect, useState } from "react";
import { askForPin } from "./cardHandOver";

export type SignInCard = { userId: string; schoolName: string; name: string; loginId: string; roleLabel: string };

/** Two copies of the card to cut out. The PIN comes from the page that opened this one, once. A reload cannot show it again. */
export function SignInCards({ card }: { card: SignInCard }) {
  const [pin, setPin] = useState<string | null | undefined>(undefined);
  useEffect(() => askForPin(card.userId, setPin), [card.userId]);
  useEffect(() => { if (pin) window.print(); }, [pin]);
  if (pin === undefined) return <p role="status">Loading…</p>;
  if (!pin) return <p role="alert">The PIN is no longer here, because it is shown only once. Close this page and give a new PIN.</p>;
  return <div className="mx-auto grid max-w-[210mm] grid-cols-1 gap-4 md:grid-cols-2 print:grid-cols-2">{[0, 1].map((copy) =>
    <section key={copy} className="flex min-h-[132mm] flex-col justify-between rounded-xl border-2 border-neutral-500 p-8">
      <div>
        <p className="text-2xl font-bold">LiberiaLearn</p>
        <p className="mt-1 text-lg font-semibold">{card.schoolName}</p>
      </div>
      <div className="space-y-3 text-lg">
        <p><span className="font-semibold">Name:</span> {card.name}</p>
        <p><span className="font-semibold">ID:</span> {card.loginId}</p>
        <p className="text-3xl font-black tracking-[0.2em]"><span className="mr-3 text-lg font-semibold tracking-normal">PIN:</span>{pin}</p>
      </div>
      <div className="space-y-1 text-lg">
        <p className="font-semibold">Go to:</p>
        <p className="font-bold">liberialearn.edu.lr</p>
        <p>Select {card.roleLabel}</p>
        <p>Enter your ID and PIN</p>
      </div>
    </section>)}</div>;
}
