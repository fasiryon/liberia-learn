"use client";
import { createContext, useContext, useMemo, type ReactNode } from "react";
const Context = createContext<Readonly<{ enabled: boolean; userId: string | null; schoolId: string | null }>>({ enabled: false, userId: null, schoolId: null });
export const useRetentionOfflineContext = () => useContext(Context);
export function RetentionOfflineProvider({ enabled, userId, schoolId, children }: { enabled: boolean; userId: string | null; schoolId: string | null; children: ReactNode }) {
  const value = useMemo(() => ({ enabled, userId, schoolId }), [enabled, userId, schoolId]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
