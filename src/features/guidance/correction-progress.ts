import type { GuidanceEvidence } from "../../types/guidance";

export const correctionProgressPolicy = {
  windowMs: 1_200,
  minObservationMs: 600,
  sampleIntervalMs: 80,
  minObservations: 4,
  maxObservations: 16,
  trendDelta: 0.18,
  trendHysteresis: 0.08,
  nearEnter: 1.22,
  nearExit: 1.32,
  stallMs: 2_600,
  retryWindowMs: 12_000,
  retryCooldownMs: 3_500,
  maxRedirects: 2,
} as const;

export type CorrectionProgressStatus =
  | "correction-needed" | "improving" | "near" | "stalled" | "worsening" | "matched" | "unavailable";

interface Observation {
  readonly at: number;
  readonly error: number;
}

export interface CorrectionProgress {
  readonly key: string;
  readonly status: CorrectionProgressStatus;
  readonly trend?: CorrectionProgressStatus;
  readonly normalizedError?: number;
  readonly startedAt: number;
  readonly initialError?: number;
  readonly observedAt?: number;
  readonly bestError?: number;
  readonly lastImprovedAt: number;
  readonly samples: readonly Observation[];
}

function medianOfThree(a: Observation, b: Observation, c: Observation) {
  return [a.error, b.error, c.error].sort((x, y) => x - y)[1];
}

export function observeCorrection(
  previous: CorrectionProgress | undefined, key: string, evidence: GuidanceEvidence | undefined,
  observedAt: number | undefined,
): CorrectionProgress | undefined {
  if (!evidence || observedAt === undefined) return;
  const { normalizedError: error } = evidence;
  const identity = `${key}:${evidence.space}:${evidence.unit}`;
  const prior = previous?.key === identity ? previous : undefined;
  const policy = correctionProgressPolicy;
  if (error === undefined || !Number.isFinite(error) || error < 0) {
    return { key: identity, status: "unavailable", startedAt: observedAt, lastImprovedAt: observedAt, samples: [] };
  }
  if (prior?.observedAt !== undefined && observedAt <= prior.observedAt) return prior;
  if (prior?.samples.length && observedAt - prior.samples[prior.samples.length - 1].at < policy.sampleIntervalMs) {
    return { ...prior, normalizedError: error, observedAt };
  }
  const samples = [...(prior?.samples ?? []).filter(sample => observedAt - sample.at <= policy.windowMs),
    { at: observedAt, error }].slice(-policy.maxObservations);
  const startedAt = prior?.startedAt ?? observedAt;
  const initialError = prior?.initialError ?? error;
  let bestError = prior?.bestError ?? error;
  let lastImprovedAt = prior?.lastImprovedAt ?? observedAt;
  let trend: CorrectionProgressStatus = "correction-needed";
  if (samples.length >= policy.minObservations && observedAt - samples[0].at >= policy.minObservationMs) {
    // Compare two local medians to avoid reading a single jump as a trend.
    const beginning = medianOfThree(samples[0], samples[1], samples[2]);
    const end = medianOfThree(samples[samples.length - 3], samples[samples.length - 2], samples[samples.length - 1]);
    const change = end - beginning;
    if (end <= bestError - policy.trendDelta) {
      bestError = end;
      lastImprovedAt = observedAt;
    }
    const enter = policy.trendDelta;
    if (change <= -(prior?.trend === "improving" ? policy.trendHysteresis : enter)) trend = "improving";
    else if (change >= (prior?.trend === "worsening" ? policy.trendHysteresis : enter)) trend = "worsening";
    else if (observedAt - lastImprovedAt >= policy.stallMs) trend = "stalled";
  }
  const nearError = samples.length >= 3
    ? medianOfThree(samples[samples.length - 3], samples[samples.length - 2], samples[samples.length - 1])
    : error;
  const status = error <= 1 ? "matched" :
    nearError <= (prior?.status === "near" ? policy.nearExit : policy.nearEnter) ? "near" : trend;
  return { key: identity, status, trend, normalizedError: error, observedAt, startedAt, initialError, bestError, lastImprovedAt, samples };
}
