export const voicePolicy = {
  minimumGapMs: 2_200,
  repeatMs: 6_500,
  timeoutMs: 12_000,
  rate: 1.08,
  pitch: 1.04,
  volume: 1,
} as const;

export interface VoiceCue {
  readonly key: string;
  readonly text: string;
  readonly interrupt?: boolean;
  readonly repeat?: boolean;
  readonly cancelOnWithdrawal?: boolean;
}

interface VoiceOutput {
  speak: (cue: VoiceCue, ended: () => void, failed: () => void) => void;
  cancel: () => void;
  failed: () => void;
}

export function createVoiceController(output: VoiceOutput, now = () => performance.now()) {
  let latest: VoiceCue | undefined;
  let playing: { cue: VoiceCue } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let lastStart = -Infinity;
  const spoken = new Map<string, number>();
  let oneShotKey: string | undefined;

  function cancel() {
    clearTimeout(watchdog);
    if (!playing) return;
    playing = undefined;
    output.cancel();
  }

  function pump() {
    clearTimeout(timer);
    const cue = latest;
    if (!cue || playing || (cue.repeat === false && oneShotKey === cue.key)) return;
    const lastSame = spoken.get(cue.key) ?? -Infinity;
    const remaining = cue.interrupt ? 0 : Math.max(
      voicePolicy.minimumGapMs - (now() - lastStart),
      voicePolicy.repeatMs - (now() - lastSame),
    );
    if (remaining > 0) {
      timer = setTimeout(pump, remaining);
      return;
    }
    const token = { cue };
    playing = token;
    lastStart = now();
    for (const [key, at] of spoken) {
      if (lastStart - at >= voicePolicy.repeatMs) spoken.delete(key);
    }
    spoken.set(cue.key, lastStart);
    if (cue.repeat === false) oneShotKey = cue.key;
    function ended() {
      if (playing !== token) return;
      clearTimeout(watchdog);
      playing = undefined;
      pump();
    }
    function failed() {
      if (playing !== token) return;
      cancel();
      latest = undefined;
      output.failed();
    }
    watchdog = setTimeout(failed, voicePolicy.timeoutMs);
    try {
      output.speak(cue, ended, failed);
    } catch {
      failed();
    }
  }

  return {
    update(cue: VoiceCue | undefined) {
      const previous = latest;
      latest = cue;
      if (oneShotKey !== cue?.key) oneShotKey = undefined;
      if (cue?.interrupt && previous?.key !== cue.key) cancel();
      // Withdraw a stale movement instruction or a shutter promise immediately.
      if (playing?.cue.key !== cue?.key &&
          (playing?.cue.cancelOnWithdrawal || playing?.cue.key === "capture:countdown")) cancel();
      pump();
    },
    reset() {
      latest = undefined;
      oneShotKey = undefined;
      lastStart = -Infinity;
      spoken.clear();
      clearTimeout(timer);
      cancel();
    },
  };
}
