"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GuidanceAction } from "../guidance/guidance-engine";
import { advanceOneCue, oneCuePolicy, type OneCueState } from "../guidance/one-cue-controller";

function jointTurn(action: GuidanceAction) {
  return action.visual?.kind === "joint" ? action.visual.turn : undefined;
}

export function useGuidanceCue(suspended: boolean, mirror: boolean) {
  const progress = useRef<OneCueState | undefined>(undefined);
  const expiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [display, setDisplay] = useState<{ action: GuidanceAction; mirror: boolean }>();

  const reset = useCallback(() => {
    clearTimeout(expiry.current);
    progress.current = undefined;
    setDisplay(undefined);
  }, []);

  useEffect(() => {
    window.addEventListener("pagehide", reset);
    document.addEventListener("visibilitychange", reset);
    return () => {
      window.removeEventListener("pagehide", reset);
      document.removeEventListener("visibilitychange", reset);
      reset();
    };
  }, [suspended, mirror, reset]);

  function sample(candidates: readonly GuidanceAction[], sampledAt: number) {
    if (suspended || document.hidden) return;
    const remaining = oneCuePolicy.maxSampleGapMs - (performance.now() - sampledAt);
    if (remaining <= 0) {
      reset();
      return;
    }
    const next = advanceOneCue(progress.current, candidates, sampledAt);
    progress.current = next;
    const action = next.eligible ? next.active?.action : undefined;
    setDisplay(previous => action
      ? previous?.action.key === action.key && previous.action.text === action.text &&
        previous.mirror === mirror && jointTurn(previous.action) === jointTurn(action) ? previous : { action, mirror }
      : undefined);
    clearTimeout(expiry.current);
    if (next.active || next.pending) expiry.current = setTimeout(reset, remaining);
  }

  const cue = !suspended && display?.mirror === mirror ? display : undefined;
  return { cue: cue?.action, sample, reset };
}
