import { depthGuidePolicy } from "../matching/match-policy";
import { correctionProgressPolicy, observeCorrection, type CorrectionProgress } from "./correction-progress";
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
  readonly depthAnchor?: number;
}

export interface OneCueState {
  readonly lastSampleAt: number;
  readonly active?: TimedCue;
  readonly pending?: TimedCue;
  readonly lastActive?: TimedCue;
  readonly missingSince?: number;
  readonly eligible?: boolean;
  readonly progress?: CorrectionProgress;
  readonly redirects?: readonly { readonly at: number; readonly from: string; readonly to: string }[];
}

function depthIsStable(cue: TimedCue, action: GuidanceAction) {
  if (action.visual?.kind !== "depth") return true;
  const current = action.evidence?.current;
  return current !== undefined && cue.depthAnchor !== undefined &&
    Math.abs(current - cue.depthAnchor) <= depthGuidePolicy.maxCurrentDrift;
}

export function advanceOneCue(
  previous: OneCueState | undefined,
  candidates: readonly GuidanceAction[],
  sampledAt: number,
): OneCueState {
  if (previous && sampledAt <= previous.lastSampleAt) return previous;
  const recent = previous && sampledAt - previous.lastSampleAt < oneCuePolicy.maxSampleGapMs
    ? previous : undefined;
  const preferred = candidates[0];
  const blocking = preferred?.priority === "blocking";
  const policy = correctionProgressPolicy;
  const prior = recent?.active;
  const current = candidates.find(cue => cue.key === prior?.action.key);
  const active = prior && current && (!blocking || current.priority === "blocking") && depthIsStable(prior, current)
    ? { ...prior, action: current } : undefined;
  const progress = active && observeCorrection(recent?.progress, active.action.key,
    active.action.evidence, active.action.observedAt);
  const redirects = (blocking || !preferred ? [] : recent?.redirects ?? [])
    .filter(entry => sampledAt - entry.at < policy.retryWindowMs ||
      (candidates.some(cue => cue.key === entry.from) && candidates.some(cue => cue.key === entry.to)));
  const latest = redirects.at(-1);
  const coolingOff = latest && sampledAt - latest.at < policy.retryCooldownMs;
  const group = active?.action.correctionGroup;
  const needsRedirect = progress?.status === "stalled" ||
    (progress?.status === "worsening" && sampledAt - progress.startedAt >= policy.stallMs);
  const alternate = group && needsRedirect && !coolingOff && redirects.length < policy.maxRedirects
    ? candidates.find(cue => cue.correctionGroup === group && cue.key !== current?.key &&
      cue.key !== current?.oppositeKey && (cue.evidence?.normalizedError ?? 0) > 1 && cue.observedAt !== undefined &&
      !redirects.some(entry => entry.from === cue.key || entry.to === cue.key))
    : undefined;
  // Only compete within the current actionable tier, and keep a correction that is making progress.
  const preferActive = active && preferred?.priority === active.action.priority &&
    (progress?.status === "improving" || progress?.status === "near" ||
      (group !== undefined && preferred.correctionGroup === group &&
        ((group === "face-orientation" && progress) || redirects.some(entry => entry.from === preferred.key))));
  const best = alternate ?? (preferActive ? active.action : preferred);
  const inactiveSince = active ? undefined : recent?.missingSince ?? (prior ? sampledAt : undefined);
  const lastActive = inactiveSince !== undefined && sampledAt - inactiveSince >= oneCuePolicy.minimumDisplayMs
    ? undefined : prior ?? recent?.lastActive;
  if (active && active.action.key === best?.key) {
    return { lastSampleAt: sampledAt, active, eligible: true, progress, redirects };
  }
  const previousPending = recent?.pending;
  const pending = best ? previousPending?.action.key === best.key && depthIsStable(previousPending, best)
    ? { ...previousPending, action: best }
    : { action: best, since: sampledAt, depthAnchor: best.visual?.kind === "depth" ? best.evidence?.current : undefined }
    : undefined;
  const opposite = !!best && best.key === lastActive?.action.oppositeKey;
  const settle = best?.personMissing ? oneCuePolicy.personMissingSettleMs
    : blocking ? oneCuePolicy.blockingSettleMs : opposite ? oneCuePolicy.oppositeSettleMs :
      best?.visual?.kind === "depth" ? depthGuidePolicy.settleMs : oneCuePolicy.settleMs;

  // Similar eligible corrections do not displace a cue merely because their ranking jittered.
  const competitive = !active || !best || active.action.priority !== best.priority ||
    best.score === undefined || active.action.score === undefined || best.score > active.action.score * 1.15;
  const maySwitch = !active || blocking ||
    ((competitive || alternate) && sampledAt - active.since >= oneCuePolicy.minimumDisplayMs);
  if (pending && maySwitch && sampledAt - pending.since >= settle) {
    return {
      lastSampleAt: sampledAt, active: { ...pending, since: sampledAt }, eligible: true,
      progress: observeCorrection(undefined, pending.action.key, pending.action.evidence, pending.action.observedAt),
      redirects: alternate && active ? [...redirects, { at: sampledAt, from: active.action.key, to: alternate.key }] : redirects,
    };
  }
  const missingSince = lastActive ? inactiveSince : undefined;
  const holdDisplay = prior?.action.visual?.kind !== "depth" && !blocking &&
    missingSince !== undefined && sampledAt - missingSince < oneCuePolicy.releaseMs;
  return { lastSampleAt: sampledAt, active: active ?? (holdDisplay ? prior : undefined),
    pending, lastActive, missingSince, eligible: !!active, progress, redirects };
}
