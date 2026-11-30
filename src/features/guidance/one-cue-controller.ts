import type { GuidanceAction } from "./guidance-engine";

export const oneCuePolicy = {
  settleMs: 300,
  blockingSettleMs: 200,
  minimumDisplayMs: 900,
  maxSampleGapMs: 500,
} as const;

interface TimedCue {
  readonly action: GuidanceAction;
  readonly since: number;
}

export interface OneCueState {
  readonly lastSampleAt: number;
  readonly active?: TimedCue;
  readonly pending?: TimedCue;
}

export function advanceOneCue(
  previous: OneCueState | undefined,
  candidates: readonly GuidanceAction[],
  sampledAt: number,
): OneCueState {
  if (previous && sampledAt <= previous.lastSampleAt) return previous;
  const recent = previous && sampledAt - previous.lastSampleAt < oneCuePolicy.maxSampleGapMs
    ? previous : undefined;
  const best = candidates[0];
  if (!best) return { lastSampleAt: sampledAt };

  // A correction is no longer eligible as soon as the corresponding issue clears.
  const active = recent?.active && candidates.some(cue => cue.key === recent.active?.action.key)
    ? recent.active : undefined;
  if (active?.action.key === best.key) return { lastSampleAt: sampledAt, active };

  const pending = recent?.pending?.action.key === best.key
    ? recent.pending : { action: best, since: sampledAt };
  const isBlocking = best.priority === "blocking";
  const settled = sampledAt - pending.since >= (isBlocking ? oneCuePolicy.blockingSettleMs : oneCuePolicy.settleMs);
  const maySwitch = !active || isBlocking || sampledAt - active.since >= oneCuePolicy.minimumDisplayMs;
  if (settled && maySwitch) return { lastSampleAt: sampledAt, active: { action: best, since: sampledAt } };

  return { lastSampleAt: sampledAt, active, pending };
}
