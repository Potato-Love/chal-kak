import type { GuidanceAction } from "./guidance-engine";

export const oneCuePolicy = {
  settleMs: 480,
  oppositeSettleMs: 900,
  blockingSettleMs: 200,
  personMissingSettleMs: 1_100,
  minimumDisplayMs: 1_400,
  releaseMs: 520,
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
  readonly lastActive?: TimedCue;
  readonly missingSince?: number;
  readonly eligible?: boolean;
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
  const prior = recent?.active;
  const current = candidates.find(cue => cue.key === prior?.action.key);
  const active = prior && current ? { action: current, since: prior.since } : undefined;
  const inactiveSince = active ? undefined : recent?.missingSince ?? (prior ? sampledAt : undefined);
  const lastActive = inactiveSince !== undefined && sampledAt - inactiveSince >= oneCuePolicy.minimumDisplayMs
    ? undefined : prior ?? recent?.lastActive;
  if (active && active.action.key === best?.key) {
    return { lastSampleAt: sampledAt, active, eligible: true };
  }
  const pending = best ? {
    action: best, since: recent?.pending?.action.key === best.key ? recent.pending.since : sampledAt,
  } : undefined;
  const blocking = best?.priority === "blocking";
  const opposite = !!best && best.key === lastActive?.action.oppositeKey;
  const settle = best?.personMissing ? oneCuePolicy.personMissingSettleMs
    : blocking ? oneCuePolicy.blockingSettleMs : opposite ? oneCuePolicy.oppositeSettleMs : oneCuePolicy.settleMs;

  // Similar eligible corrections do not displace a cue merely because their ranking jittered.
  const competitive = !active || !best || active.action.priority !== best.priority ||
    best.score === undefined || active.action.score === undefined || best.score > active.action.score * 1.15;
  const maySwitch = !active || blocking ||
    (competitive && sampledAt - active.since >= oneCuePolicy.minimumDisplayMs);
  if (pending && maySwitch && sampledAt - pending.since >= settle) {
    return { lastSampleAt: sampledAt, active: { action: pending.action, since: sampledAt }, eligible: true };
  }
  const missingSince = lastActive ? inactiveSince : undefined;
  const holdDisplay = !blocking && missingSince !== undefined && sampledAt - missingSince < oneCuePolicy.releaseMs;
  return { lastSampleAt: sampledAt, active: active ?? (holdDisplay ? prior : undefined),
    pending, lastActive, missingSince, eligible: !!active };
}
