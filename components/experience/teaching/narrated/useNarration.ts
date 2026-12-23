"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { NarrationClip } from "@/components/experience/teaching/v4/shared";
import { speakingSeconds } from "@/lib/learner-experience/teaching/models/narratedPicture";

/** RECORDED: an approved recording. DEVICE: this device's own voice. NONE: no sound, the words and picture still move. */
export type SoundSource = "RECORDED" | "DEVICE" | "NONE";
export const SLOW = 0.75;

const speech = () => (typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance === "function" ? window.speechSynthesis : null);

/**
 * Plays sentences one at a time and moves a picture with them. A sentence ends when its sound has ended and its drawing
 * has finished, so the two cannot drift apart. Nothing starts by itself, and leaving the page stops the sound.
 */
export function useNarration({ sentences, clips, pauseBefore, onFinished }: {
  sentences: readonly string[];
  clips: Readonly<Record<string, NarrationClip>>;
  /** Stop before this sentence and let the learner answer first; null to play straight through. */
  pauseBefore: number | null;
  onFinished: () => void;
}) {
  const [step, setStep] = useState(0);
  /** How far this sentence's movement has gone, 0 to 1. */
  const [progress, setProgress] = useState(1);
  const [status, setStatus] = useState<"IDLE" | "PLAYING" | "ASKING" | "FINISHED">("IDLE");
  const [slow, setSlow] = useState(false);
  /** Null until the page knows what this device can do. */
  const [source, setSource] = useState<SoundSource | null>(null);
  /** Once one recording fails, the device reads the rest, so two voices never take turns. */
  const lostRecording = useRef(false);
  /** Each start or stop takes a new number, so a late event from an earlier sentence is ignored. */
  const run = useRef(0);
  const frame = useRef(0);
  const audio = useRef<HTMLAudioElement | null>(null);
  const live = useRef({ sentences, clips, pauseBefore, onFinished });
  live.current = { sentences, clips, pauseBefore, onFinished };

  // One voice for the whole picture: recordings only when every sentence has one.
  const recorded = sentences.every((sentence) => clips[sentence]);
  useEffect(() => { setSource(recorded ? "RECORDED" : speech() ? "DEVICE" : "NONE"); }, [recorded]);

  const silence = useCallback(() => {
    run.current += 1;
    cancelAnimationFrame(frame.current);
    if (audio.current) { audio.current.pause(); audio.current.onended = audio.current.onerror = audio.current.ontimeupdate = null; audio.current = null; }
    speech()?.cancel();
  }, []);
  useEffect(() => silence, [silence]);

  const play = useCallback((from: number, slower: boolean) => {
    silence();
    const mine = run.current, now = live.current, sentence = now.sentences[from], rate = slower ? SLOW : 1;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const expected = (speakingSeconds(sentence) / rate) * 1000, started = performance.now();
    let heard = false;
    const end = () => { if (mine === run.current) heard = true; };
    const waitInstead = () => { window.setTimeout(end, Math.max(0, expected - (performance.now() - started))); };
    const speakOnDevice = () => {
      const voice = speech();
      if (!voice) { setSource("NONE"); waitInstead(); return; }
      setSource("DEVICE");
      const words = new SpeechSynthesisUtterance(sentence);
      words.lang = "en"; words.rate = 0.95 * rate; words.onend = end;
      // Another reader on the page took the voice: pause here. Any other failure: go on by time.
      words.onerror = (event) => {
        if (mine !== run.current) return;
        if (event.error === "canceled" || event.error === "interrupted") { silence(); setStatus("IDLE"); } else { setSource("NONE"); waitInstead(); }
      };
      voice.speak(words);
    };
    setStep(from); setProgress(still ? 1 : 0); setStatus("PLAYING");

    const clip = !lostRecording.current && now.sentences.every((text) => now.clips[text]) ? now.clips[sentence] : undefined;
    if (clip) {
      const player = new Audio(clip.src), until = clip.end ?? Infinity;
      let failed = false;
      const fallBack = () => { if (mine !== run.current || failed) return; failed = lostRecording.current = true; player.pause(); speakOnDevice(); };
      audio.current = player; setSource("RECORDED");
      player.currentTime = clip.start ?? 0; player.playbackRate = rate;
      player.onended = end; player.onerror = fallBack;
      player.ontimeupdate = () => { if (player.currentTime >= until) { player.pause(); end(); } };
      Promise.resolve(player.play()).catch(fallBack);
    } else speakOnDevice();

    const tick = () => {
      if (mine !== run.current) return;
      const passed = performance.now() - started, moved = still ? 1 : Math.min(1, passed / (expected * 0.85));
      setProgress(moved);
      // Some phones never say that speech has ended. Do not leave the learner waiting.
      if ((!heard && passed < expected * 2.5 + 3000) || moved < 1) { frame.current = requestAnimationFrame(tick); return; }
      const next = from + 1;
      if (next === live.current.sentences.length) { silence(); setStatus("FINISHED"); live.current.onFinished(); }
      else if (next === live.current.pauseBefore) { silence(); setStatus("ASKING"); }
      else play(next, slower);
    };
    frame.current = requestAnimationFrame(tick);
  }, [silence]);

  return {
    step, progress, status, slow, source,
    play: (from: number) => play(from, slow),
    pause: () => { silence(); setProgress(1); setStatus("IDLE"); },
    toggleSlow: () => { setSlow(!slow); if (status === "PLAYING") play(step, !slow); },
  };
}
