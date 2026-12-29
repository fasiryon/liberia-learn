"use client";

import { useSyncExternalStore } from "react";
import { publishActivePartition } from "@/lib/offline/activePartition";

export type SessionPartitionInput = {
  userId?: string | null;
  kioskStudentId?: string | null;
  schoolId?: string | null;
  deviceId?: string | null;
};

export type SessionPartition = {
  userId: string | null;
  kioskStudentId: string | null;
  schoolId: string;
  deviceId: string;
  key: string;
};

const DEVICE_ID_KEY = "liberialearn_device_id";
const USER_ID_KEY = "liberialearn_user_id";
const KIOSK_STUDENT_ID_KEY = "liberialearn_kiosk_student_id";
const SCHOOL_ID_KEY = "liberialearn_school_id";

let activeSessionPartition: SessionPartitionInput | null = null;
/** Stands in when the browser denies storage: the page still works, and nothing is kept. */
let deviceWithoutStorage: string | null = null;

const stored = {
  get: (key: string): string | null => { try { return window.localStorage.getItem(key); } catch { return null; } },
  set: (key: string, value: string): boolean => { try { window.localStorage.setItem(key, value); return true; } catch { return false; } },
  remove: (key: string): void => { try { window.localStorage.removeItem(key); } catch { /* storage unavailable */ } },
};

function clean(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function createUuid() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random()}`;
}

export function getOrCreateDeviceId(): string {
  if (typeof window === "undefined") return "server-device";
  const existing = clean(stored.get(DEVICE_ID_KEY)) ?? deviceWithoutStorage;
  if (existing) return existing;
  const next = createUuid();
  if (!stored.set(DEVICE_ID_KEY, next)) deviceWithoutStorage = next;
  return next;
}

function getStoredIdentity(): SessionPartitionInput {
  if (typeof window === "undefined") return {};
  return {
    userId: clean(stored.get(USER_ID_KEY)),
    kioskStudentId: clean(stored.get(KIOSK_STUDENT_ID_KEY)),
    schoolId: clean(stored.get(SCHOOL_ID_KEY)),
    deviceId: clean(stored.get(DEVICE_ID_KEY)),
  };
}

/**
 * Who took the device last. A session request can answer late, after another pupil signed in or after a sign-out. Each
 * request takes a number when it starts, and its answer counts only if nothing newer was installed meanwhile.
 */
let identityClock = 0, installedAt = 0;

export function setActiveSessionPartition(partition: SessionPartitionInput): void {
  claimSessionPartition(partition);
  announce();
}

/** The same without telling the open page: for a first render, when nothing may be updated yet. */
export function claimSessionPartition(partition: SessionPartitionInput): void {
  installedAt = ++identityClock;
  install(partition);
}

function install(partition: SessionPartitionInput): void {
  activeSessionPartition = {
    userId: clean(partition.userId),
    kioskStudentId: clean(partition.kioskStudentId),
    schoolId: clean(partition.schoolId),
    deviceId: clean(partition.deviceId),
  };

  if (typeof window === "undefined") return;

  if (activeSessionPartition.userId) {
    stored.set(USER_ID_KEY, activeSessionPartition.userId);
  } else {
    stored.remove(USER_ID_KEY);
  }

  if (activeSessionPartition.kioskStudentId) {
    stored.set(KIOSK_STUDENT_ID_KEY, activeSessionPartition.kioskStudentId);
  } else {
    stored.remove(KIOSK_STUDENT_ID_KEY);
  }

  if (activeSessionPartition.schoolId) {
    stored.set(SCHOOL_ID_KEY, activeSessionPartition.schoolId);
  } else {
    stored.remove(SCHOOL_ID_KEY);
  }

  stored.set(DEVICE_ID_KEY, activeSessionPartition.deviceId ?? getOrCreateDeviceId());
  countTurn();
}

export function clearActiveSessionPartition(): void {
  installedAt = ++identityClock;
  activeSessionPartition = null;
  announce();
}

export function clearStoredSessionIdentity(): void {
  if (typeof window === "undefined") return;
  stored.remove(USER_ID_KEY);
  stored.remove(KIOSK_STUDENT_ID_KEY);
  stored.remove(SCHOOL_ID_KEY);
}

export async function detectAndSetActiveSessionPartition(): Promise<SessionPartition> {
  const asked = ++identityClock;
  try {
    const res = await fetch("/api/auth/session", { cache: "no-store" });
    if (res.ok) {
      const session = await res.json();
      const user = session?.user ?? null;
      if (asked > installedAt) {
        installedAt = asked;
        install({ userId: clean(user?.id), schoolId: clean(user?.schoolId) });
        announce();
      }
    }
  } catch {
    // Keep existing/stored identity if session lookup fails.
  }
  const resolved = resolveSessionPartition();
  await publishActivePartition(resolved.userId || resolved.kioskStudentId ? resolved.key : null);
  return resolved;
}

export function resolveSessionPartition(partition?: SessionPartitionInput): SessionPartition {
  const source = {
    ...getStoredIdentity(),
    ...activeSessionPartition,
    ...partition,
  };
  const userId = clean(source.userId);
  const kioskStudentId = userId ? null : clean(source.kioskStudentId);
  const schoolId = clean(source.schoolId) ?? "unknown-school";
  const deviceId = clean(source.deviceId) ?? getOrCreateDeviceId();
  const principal = userId ? `u:${userId}` : kioskStudentId ? `k:${kioskStudentId}` : "anon";

  return {
    userId,
    kioskStudentId,
    schoolId,
    deviceId,
    key: `${principal}|s:${schoolId}|d:${deviceId}`,
  };
}

/**
 * Whose work this page may read and save. Only an identity that the server confirmed counts (the signed-in page, or the session
 * request); one left in storage may be the last pupil's. Null means unknown: the page works, and it restores and saves nothing.
 */
export function confirmedPupil(): string | null {
  const own = activeSessionPartition;
  return own?.userId || own?.kioskStudentId ? resolveSessionPartition().key : null;
}

const listeners = new Set<() => void>();
let lastPupil: string | null = null, pupilTurn = 0;
function countTurn(): void {
  const pupil = confirmedPupil();
  // One pupil after another starts a new turn. Learning who the first one is does not.
  if (pupil && lastPupil && pupil !== lastPupil) pupilTurn += 1;
  if (pupil) lastPupil = pupil;
}
function announce(): void {
  for (const listener of [...listeners]) listener();
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useConfirmedPupil = (): string | null => useSyncExternalStore(subscribe, confirmedPupil, () => null);
/** Changes when another pupil takes the device. As a key it drops everything the page still holds from the last one. */
export const usePupilTurn = (): number => useSyncExternalStore(subscribe, () => pupilTurn, () => 0);
