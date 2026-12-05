"use client";

import { useEffect, useRef, useState } from "react";
import { advanceAutoShoot, autoShootPolicy, type StableWindow } from "../capture/auto-shoot";
import type { CaptureFeedback } from "../guidance/capture-feedback";


export function useAutoShoot<T>(enabled: boolean, onCapture: (sample: T, anchor: T) => void, stable: (a: T, b: T) => boolean) {
  const progress = useRef<StableWindow<T> | null>(null);
  const expiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const notice = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<CaptureFeedback>();
  const inCountdown = useRef(false);

  useEffect(() => {
    function cancel() {
      clearTimeout(expiry.current);
      clearTimeout(notice.current);
      notice.current = undefined;
      progress.current = null;
      inCountdown.current = false;
      setCountdown(null);
      setFeedback(undefined);
    }
    window.addEventListener("pagehide", cancel);
    document.addEventListener("visibilitychange", cancel);
    return () => {
      window.removeEventListener("pagehide", cancel);
      document.removeEventListener("visibilitychange", cancel);
      cancel();
    };
  }, [enabled, stable]);

  function announceCancellation() {
    setFeedback("cancelled");
    clearTimeout(notice.current);
    notice.current = setTimeout(() => {
      notice.current = undefined;
      setFeedback(undefined);
    }, 1_800);
  }

  function observe(pose: T | undefined, sampledAt: number, eyeCorrection = false) {
    if (!enabled || document.hidden) return;
    clearTimeout(expiry.current);
    const fresh = performance.now() - sampledAt < autoShootPolicy.maxSampleGapMs;
    const previous = progress.current;
    const next = advanceAutoShoot(previous, fresh ? pose : undefined, sampledAt, stable);
    const abandoned = inCountdown.current && next.countdown === null && !next.shouldCapture;
    progress.current = next.window;
    inCountdown.current = next.countdown !== null;
    setCountdown(next.countdown);
    if (eyeCorrection) {
      clearTimeout(notice.current);
      notice.current = undefined;
      setFeedback(undefined);
    } else if (abandoned) announceCancellation();
    else if (next.countdown !== null) {
      clearTimeout(notice.current);
      notice.current = undefined;
      setFeedback("countdown");
    } else if (!notice.current) {
      const restarted = !!previous && next.window?.startedAt === sampledAt;
      setFeedback(last => {
        if (!next.window) return undefined;
        if (restarted || (last === "moving" && sampledAt - next.window.startedAt < 350)) return "moving";
        return "holding";
      });
    }
    if (next.window) {
      expiry.current = setTimeout(() => {
        progress.current = null;
        setCountdown(null);
        if (inCountdown.current) announceCancellation();
        else if (!notice.current) setFeedback(undefined);
        inCountdown.current = false;
      }, autoShootPolicy.maxSampleGapMs);
    }
    if (next.shouldCapture && pose && next.anchor) onCapture(pose, next.anchor);
  }

  return { countdown: enabled ? countdown : null, feedback: enabled ? feedback : undefined, observe };
}
