"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CorrectionProgress } from "../guidance/correction-progress";
import type { GuidanceAction } from "../guidance/guidance-engine";
import { advanceOneCue, oneCuePolicy, type OneCueState } from "../guidance/one-cue-controller";

import type { GuidePoint, GuideVector3 } from "../../types/guidance";

function sameDirection(a?: GuidePoint | GuideVector3, b?: GuidePoint | GuideVector3) {
  return a?.x === b?.x && a?.y === b?.y &&
    (a && "z" in a ? a.z : undefined) === (b && "z" in b ? b.z : undefined);
}

function sameVisual(a: GuidanceAction["visual"], b: GuidanceAction["visual"]) {
  if (a?.kind !== b?.kind) return false;
  if (a?.kind === "joint" && b?.kind === "joint") return a.deltaDegrees === b.deltaDegrees;
  if (a?.kind === "segment" && b?.kind === "segment") return sameDirection(a.targetDirection, b.targetDirection);
  if (a?.kind === "depth" && b?.kind === "depth") return sameDirection(a.targetDirection, b.targetDirection) &&
    sameDirection(a.currentDirection, b.currentDirection);
  return true;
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
          previous.normalizedError === normalizedError && sameVisual(previous.action.visual, action.visual) &&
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
