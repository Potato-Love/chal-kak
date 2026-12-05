"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CorrectionProgress } from "../guidance/correction-progress";
import type { GuidanceAction } from "../guidance/guidance-engine";
import { advanceOneCue, oneCuePolicy, type OneCueState } from "../guidance/one-cue-controller";

function jointTurn(action: GuidanceAction) {
  return action.visual?.kind === "joint" ? action.visual.turn : undefined;
}

export function useGuidanceCue(suspended: boolean, mirror: boolean, session: string) {
  const progress = useRef<OneCueState | undefined>(undefined);
  const expiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const frameSize = useRef<string | undefined>(undefined);
  const [display, setDisplay] = useState<{
    action: GuidanceAction; mirror: boolean; session: string;
    status?: CorrectionProgress["status"]; normalizedError?: number;
  }>();

  const reset = useCallback(() => {
    clearTimeout(expiry.current);
    progress.current = undefined;
    frameSize.current = undefined;
    setDisplay(undefined);
  }, []);

  useEffect(() => {
    window.addEventListener("pagehide", reset);
    window.addEventListener("resize", reset);
    document.addEventListener("visibilitychange", reset);
    return () => {
      window.removeEventListener("pagehide", reset);
      window.removeEventListener("resize", reset);
      document.removeEventListener("visibilitychange", reset);
      reset();
    };
  }, [suspended, mirror, session, reset]);

  function sample(candidates: readonly GuidanceAction[], sampledAt: number, dimensions: string) {
    if (suspended || document.hidden) return;
    const remaining = oneCuePolicy.maxSampleGapMs - (performance.now() - sampledAt);
    if (remaining <= 0) {
      reset();
      return;
    }
    if (frameSize.current !== dimensions) {
      frameSize.current = dimensions;
      progress.current = undefined;
    }
    const next = advanceOneCue(progress.current, candidates, sampledAt);
    progress.current = next;
    const action = next.eligible ? next.active?.action : undefined;
    const { status, normalizedError } = next.progress ?? {};
    setDisplay(previous => {
      if (!action) return;
      if (previous?.action.key === action.key && previous.action.text === action.text &&
          previous.mirror === mirror && previous.session === session && previous.status === status &&
          previous.normalizedError === normalizedError && jointTurn(previous.action) === jointTurn(action) &&
          previous.action.evidence?.current === action.evidence?.current &&
          previous.action.evidence?.target === action.evidence?.target) return previous;
      return { action, mirror, session, status, normalizedError };
    });
    clearTimeout(expiry.current);
    if (next.active || next.pending) {
      const deadline = (action ?? next.pending?.action)?.expiresAt;
      const delay = deadline === undefined ? remaining : Math.min(remaining, Math.max(0, deadline - performance.now()));
      expiry.current = setTimeout(reset, delay);
    }
  }

  const cue = !suspended && display?.mirror === mirror && display.session === session ? display : undefined;
  return { cue: cue?.action, status: cue?.status, normalizedError: cue?.normalizedError, sample, reset };
}
