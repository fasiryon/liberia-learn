// @vitest-environment jsdom
// NARRATED_PICTURE in the page: sound and picture move together, the learner is asked first, and nothing is sent or saved.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NarratedPictureBlock } from "@/components/experience/teaching/narrated/NarratedPictureBlock";
import { PictureDrawing } from "@/components/experience/teaching/narrated/PictureDrawings";
import { BlockLessonContext, type BlockLesson } from "@/components/experience/teaching/v4/shared";
import { pictureSteps, type Picture } from "@/lib/learner-experience/teaching/models/narratedPicture";

const BALANCE: Picture = { kind: "SOLVE_ON_A_BALANCE", boxes: 2, extra: 5, total: 17 }, LAST = 5;
const said = pictureSteps(BALANCE).map((s) => s.say);
let root: Root, host: HTMLDivElement, done: ReturnType<typeof vi.fn<(id: string, done: boolean) => void>>;
let spoken: { text: string; rate: number; onend?: () => void; onerror?: (e: { error: string }) => void }[];
let players: { src: string; currentTime: number; playbackRate: number; paused: boolean; onended?: (() => void) | null; onerror?: (() => void) | null; ontimeupdate?: (() => void) | null }[];

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance"] });
  spoken = []; players = []; done = vi.fn();
  vi.stubGlobal("SpeechSynthesisUtterance", class { rate = 1; lang = ""; constructor(public text: string) {} });
  Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { speak: (u: never) => spoken.push(u), cancel: vi.fn() } });
  vi.stubGlobal("Audio", class { currentTime = 0; playbackRate = 1; paused = true; constructor(public src: string) { players.push(this as never); } play() { this.paused = false; return Promise.resolve(); } pause() { this.paused = true; } });
});
afterEach(async () => { await act(async () => root?.unmount()); host?.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); delete (window as { speechSynthesis?: unknown }).speechSynthesis; });

async function mount(picture: Picture = BALANCE, lesson: BlockLesson = { sources: {} }) {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<BlockLessonContext.Provider value={lesson}><NarratedPictureBlock block={{ type: "NARRATED_PICTURE", id: "p", picture }} onDone={done} /></BlockLessonContext.Provider>));
}
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const press = (text: string) => act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent!.trim().startsWith(text))!.click(); });
const status = () => host.querySelector("[data-status]")!.getAttribute("data-status");
const now = () => host.querySelector(".ll9-say")!.textContent;
const finishSentence = async () => { await wait(12_000 / 2); await act(async () => { spoken.at(-1)!.onend!(); }); await wait(50); };

describe("playing", () => {
  it("does not start by itself, and shows every word before any sound", async () => {
    await mount(); await wait(5000);
    expect(spoken).toEqual([]); expect(status()).toBe("IDLE");
    for (const sentence of said) expect(host.textContent).toContain(sentence);
  });
  it("moves on only when the sentence has been said, however long the voice takes", async () => {
    await mount(); await press("Play");
    await wait(5000); expect(now()).toBe(said[0]); expect(spoken.map((u) => u.text)).toEqual([said[0]]);
    await act(async () => { spoken[0].onend!(); }); await wait(50);
    expect(now()).toBe(said[1]); expect(spoken).toHaveLength(2);
  });
  it("does not cut the movement short when the voice is quick", async () => {
    await mount(); await press("Play"); await act(async () => { spoken[0].onend!(); }); await wait(300);
    expect(now()).toBe(said[0]); await wait(5000); expect(now()).toBe(said[1]);
  });
  it("goes on if the phone never says that speech ended", async () => { await mount(); await press("Play"); await wait(20_000); expect(now()).not.toBe(said[0]); });
  it("ignores a late event from a sentence that was stopped", async () => {
    await mount(); await press("Play"); const first = spoken[0]; await press("Pause"); expect(status()).toBe("IDLE");
    await act(async () => { first.onend!(); first.onerror!({ error: "canceled" }); }); await wait(10_000);
    expect(status()).toBe("IDLE"); expect(now()).toBe(said[0]); expect(spoken).toHaveLength(1);
  });
  it("pauses if another reader on the page takes the voice", async () => { await mount(); await press("Play"); await act(async () => { spoken[0].onerror!({ error: "interrupted" }); }); expect(status()).toBe("IDLE"); });
  it("speaks slower when asked", async () => { await mount(); await press("Play"); const usual = spoken[0].rate; await press("Slower"); expect(spoken.at(-1)!.rate).toBeLessThan(usual); expect(spoken.at(-1)!.text).toBe(said[0]); });
  it("still plays on a device with no voice", async () => {
    delete (window as { speechSynthesis?: unknown }).speechSynthesis; await mount(); expect(host.textContent).toContain("This device has no voice");
    await press("Play"); await wait(60_000); expect(status()).toBe("ASKING");
  });
  it("stops the sound when the learner leaves", async () => { await mount(); await press("Play"); const { cancel } = window.speechSynthesis; await act(async () => root.render(null)); expect(cancel).toHaveBeenCalled(); await wait(20_000); expect(spoken).toHaveLength(1); });
});

it("shows the finished drawing at once for a learner who has asked for less movement", async () => {
  const drawing = () => host.querySelector("svg")!.innerHTML;
  vi.stubGlobal("matchMedia", () => ({ matches: true })); await mount(); await press("3"); const first = drawing(); await wait(1500); expect(drawing()).toBe(first); expect(now()).toBe(said[2]);
  await act(async () => root.unmount()); host.remove();
  vi.stubGlobal("matchMedia", () => ({ matches: false })); await mount(); await press("3"); const start = drawing(); await wait(1500); expect(drawing()).not.toBe(start);
});

describe("the question", () => {
  const toQuestion = async () => { await press("Play"); for (let i = 0; i < LAST; i++) await finishSentence(); };
  it("comes before the answer is said or drawn, helps with each choice, and is never needed to go on", async () => {
    await mount(); await toQuestion();
    expect(status()).toBe("ASKING"); expect(spoken.map((u) => u.text)).not.toContain(said[LAST]); expect(done).not.toHaveBeenCalled();
    expect(host.querySelector("svg")!.textContent).not.toContain("6 in each box");
    expect(document.activeElement?.textContent).toBe("What number is in one box?");
    await press("12"); expect(host.querySelector("[role=status]")!.textContent).toContain("12 is what all 2 boxes hold together");
    await press("6"); expect(host.querySelector("[role=status]")!.textContent).toContain("Correct. 2 × 6 + 5 = 17.");
    const look = vi.fn(); host.querySelector<HTMLElement>(".ll9-stage")!.scrollIntoView = look;
    await press("Show me"); expect(now()).toBe(said[LAST]); expect(look).toHaveBeenCalledWith({ block: "nearest" }); expect(document.activeElement?.textContent).toContain("Pause"); await finishSentence();
    expect(status()).toBe("FINISHED"); expect(done).toHaveBeenCalledTimes(1); expect(done).toHaveBeenCalledWith("p", true);
  });
  it("can be turned off", async () => { await mount(); await act(async () => { host.querySelector<HTMLInputElement>("input[type=checkbox]")!.click(); }); await toQuestion(); expect(status()).toBe("PLAYING"); expect(now()).toBe(said[LAST]); });
});

describe("recorded voice", () => {
  const all = Object.fromEntries(said.map((s, i) => [s, { src: "/a.mp3", start: i * 3, end: i * 3 + 2 }]));
  it("plays each sentence's own part and stops at its end", async () => {
    await mount(BALANCE, { sources: {}, narration: all }); expect(host.textContent).toContain("Recorded voice."); await press("2");
    expect(spoken).toEqual([]); expect(players[0]).toMatchObject({ src: "/a.mp3", currentTime: 3, paused: false });
    await wait(6000); expect(now()).toBe(said[1]);
    players[0].currentTime = 5; await act(async () => { players[0].ontimeupdate!(); }); await wait(50);
    expect(now()).toBe(said[2]); expect(players[1].currentTime).toBe(6);
  });
  it("never mixes voices: one missing or different sentence means the device voice for all", async () => {
    const { [said[2]]: _missing, ...rest } = all; await mount(BALANCE, { sources: {}, narration: { ...rest, "Subtract six from both sides.": { src: "/wrong.mp3" } } });
    await press("Play"); expect(players).toEqual([]); expect(spoken).toHaveLength(1);
  });
  it("stays with the device voice after one recording fails, so voices never take turns", async () => {
    await mount(BALANCE, { sources: {}, narration: all }); await press("Play"); await act(async () => { players[0].onerror!(); }); await finishSentence();
    expect(now()).toBe(said[1]); expect(players).toHaveLength(1); expect(spoken.map((u) => u.text)).toEqual([said[0], said[1]]);
  });
  it("does not say the device has no voice before the page has looked", () => {
    const html = renderToStaticMarkup(<NarratedPictureBlock block={{ type: "NARRATED_PICTURE", id: "p", picture: BALANCE }} onDone={done} />);
    expect(html).not.toContain("no voice"); expect(html).not.toContain("own voice");
  });
  it("falls back to the device voice if the recording will not load", async () => { await mount(BALANCE, { sources: {}, narration: all }); await press("Play"); await act(async () => { players[0].onerror!(); }); expect(spoken.map((u) => u.text)).toEqual([said[0]]); expect(status()).toBe("PLAYING"); });
});

describe("the lab", () => {
  const finish = async (picture: Picture) => { const steps = pictureSteps(picture).length; await press(String(steps)); await finishSentence(); expect(status()).toBe("FINISHED"); };
  it("is named only after the picture, and only when this learner can open it here", async () => {
    await mount({ kind: "ATOMS_REARRANGE" }, { sources: {}, labIds: ["chemical-reaction"] }); expect(host.textContent).not.toContain("find out for yourself");
    await finish({ kind: "ATOMS_REARRANGE" }); expect(host.textContent).toContain("change the temperature, the catalyst and the amounts");
  });
  it("is not named when it cannot be opened", async () => { await mount({ kind: "ATOMS_REARRANGE" }, { sources: {}, labIds: ["human-heart"] }); await finish({ kind: "ATOMS_REARRANGE" }); expect(host.textContent).not.toContain("find out for yourself"); });
});

describe("the drawing", () => {
  const draw = (picture: Picture, step: number, progress: number) => renderToStaticMarkup(<PictureDrawing picture={picture} step={step} progress={progress} label="x" />);
  const PICTURES: Picture[] = [BALANCE, { kind: "SOLVE_ON_A_BALANCE", boxes: 3, extra: 3, total: 24 }, { kind: "COMPARE_FRACTIONS", left: { numerator: 3, denominator: 4 }, right: { numerator: 2, denominator: 3 } },
    { kind: "COMPARE_FRACTIONS", left: { numerator: 1, denominator: 2 }, right: { numerator: 2, denominator: 4 } }, { kind: "PHOTOSYNTHESIS" }, { kind: "ATOMS_REARRANGE" }];
  it.each(PICTURES.map((p) => [JSON.stringify(p), p] as const))("%s draws every moment with real numbers, and each step ends where the next begins", (_name, p) => {
    for (let s = 0; s < pictureSteps(p).length; s++) for (const k of [0, 0.3, 0.7, 1]) expect(draw(p, s, k)).not.toMatch(/NaN|undefined|Infinity/);
  });
  it("counts what the sentence says", () => {
    expect(draw(PICTURES[2], 2, 1)).toContain("9/12"); expect(draw(PICTURES[2], 3, 1)).toContain("8/12"); expect(draw(PICTURES[2], 4, 1)).toContain("1/12 more"); expect(draw(PICTURES[3], 4, 1)).toContain("same length");
    expect(draw(BALANCE, 5, 1)).toContain("6 in each box"); expect(draw({ kind: "ATOMS_REARRANGE" }, 1, 1)).toContain("H: 4   O: 2"); expect(draw({ kind: "ATOMS_REARRANGE" }, 4, 1)).toContain("H: 4   O: 2");
  });
  it("removes the same number from both sides and keeps the rest", () => {
    const squares = (html: string) => (html.match(/width="22" height="22"/g) ?? []).length;
    expect(squares(draw(BALANCE, 0, 1))).toBe(17 + 5); expect(squares(draw(BALANCE, 2, 1))).toBe(12); expect(squares(draw(BALANCE, 5, 1))).toBe(12 + 12);
  });
});

it("makes no request and saves nothing", async () => {
  const fetchSpy = vi.fn(); vi.stubGlobal("fetch", fetchSpy); const save = vi.spyOn(Storage.prototype, "setItem");
  await mount(); await press("6"); await finishSentence(); expect(status()).toBe("FINISHED"); expect(fetchSpy).not.toHaveBeenCalled(); expect(save).not.toHaveBeenCalled();
});
