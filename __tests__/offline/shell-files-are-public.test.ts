import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next-auth/jwt", () => ({ getToken: vi.fn(async () => null) }));
import { middleware } from "@/middleware";

/**
 * The service worker installs all of its files or none. One file that the sign-in gate sends to the login page
 * stops offline use for everybody, and only a real browser would notice.
 */
const worker = readFileSync(resolve(process.cwd(), "public/sw.js"), "utf8");
const shell = [...(/const APP_SHELL = \[([\s\S]*?)\]/.exec(worker)?.[1] ?? "").matchAll(/"(\/[^"]*)"/g)].map((match) => match[1]);
const imported = [...worker.matchAll(/importScripts\("(\/[^"]+)"/g)].map((match) => match[1]);

describe("files the offline worker needs", () => {
  it("finds the lists it checks", () => {
    expect(shell).toContain("/offline.html");
    expect(imported.length).toBeGreaterThan(0);
  });
  it.each([...new Set(["/sw.js", ...shell, ...imported])])("%s opens without signing in", async (path) => {
    const response = await middleware(new NextRequest(`http://localhost:3000${path}`));
    expect(response?.headers.get("location") ?? null).toBeNull();
    expect(response?.status ?? 200).toBe(200);
  });
});
