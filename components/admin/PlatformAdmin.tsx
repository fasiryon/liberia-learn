"use client";
import { createContext, useContext, type ReactNode } from "react";

// Only decides which buttons to show. The server checks every request itself.
const PlatformAdmin = createContext(false);
export const PlatformAdminProvider = ({ value, children }: { value: boolean; children: ReactNode }) => <PlatformAdmin.Provider value={value}>{children}</PlatformAdmin.Provider>;
export const usePlatformAdmin = () => useContext(PlatformAdmin);
