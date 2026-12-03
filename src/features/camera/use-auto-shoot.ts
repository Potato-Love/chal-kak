"use client";

import { useEffect, useRef, useState } from "react";
import { advanceAutoShoot, autoShootPolicy } from "../capture/auto-shoot";
import type { PoseData } from "../../types/pose";

export function useAutoShoot(enabled: boolean, onCapture: (sample: PoseData) => void, indices?: readonly number[]) {
  const progress = useRef<ReturnType<typeof advanceAutoShoot>["window"]>(null);
  const expiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [countdown, setCountdown] = useState<number | null>(null);

  useEffect(() => {
    function cancel() {
      clearTimeout(expiry.current);
      progress.current = null;
      setCountdown(null);
    }
    window.addEventListener("pagehide", cancel);
    document.addEventListener("visibilitychange", cancel);
    return () => {
      window.removeEventListener("pagehide", cancel);
      document.removeEventListener("visibilitychange", cancel);
      cancel();
    };
  }, [enabled, indices]);

  function observe(pose: PoseData | undefined, sampledAt: number) {
    if (!enabled || document.hidden) return;
    clearTimeout(expiry.current);
    const fresh = performance.now() - sampledAt < autoShootPolicy.maxSampleGapMs;
    const next = advanceAutoShoot(progress.current, fresh ? pose : undefined, sampledAt, indices);
    progress.current = next.window;
    setCountdown(next.countdown);
    if (next.window) {
      expiry.current = setTimeout(() => {
        progress.current = null;
        setCountdown(null);
      }, autoShootPolicy.maxSampleGapMs);
    }
    if (next.shouldCapture && pose) onCapture(pose);
  }

  return { countdown: enabled ? countdown : null, observe };
}
