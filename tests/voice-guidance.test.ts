import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureVoiceCue } from "../src/features/guidance/capture-feedback";
import { createVoiceController, voicePolicy, type VoiceCue } from "../src/features/guidance/voice-controller";

const cue = (key: string, opts?: Partial<VoiceCue>): VoiceCue => ({ key, text: key, ...opts });

function player() {
  const events: { cue: VoiceCue; end: () => void; fail: () => void }[] = [];
  const output = {
    speak: vi.fn((cue: VoiceCue, end: () => void, fail: () => void) => { events.push({ cue, end, fail }); }),
    cancel: vi.fn(),
    failed: vi.fn(),
  };
  return { ...createVoiceController(output, Date.now), output, events };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
afterEach(() => vi.useRealTimers());

describe("voice output", () => {
  it("lets speech finish and keeps only the newest candidate", () => {
    const voice = player();
    voice.update(cue("first"));
    voice.update(cue("second"));
    voice.update(cue("third"));
    vi.advanceTimersByTime(2400);
    expect(voice.events).toHaveLength(1);
    expect(voice.output.cancel).not.toHaveBeenCalled();
    voice.events[0].end();
    expect(voice.events.map(event => event.cue.key)).toEqual(["first", "third"]);
  });

  it("discards an invalidated cue and enforces the normal gap and repeat interval", () => {
    const voice = player();
    voice.update(cue("first"));
    voice.update(cue("stale"));
    voice.update(undefined);
    voice.events[0].end();
    vi.advanceTimersByTime(1_000);
    expect(voice.events).toHaveLength(1);
    voice.update(cue("next"));
    vi.advanceTimersByTime(voicePolicy.minimumGapMs - 1_001);
    expect(voice.events).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(voice.events[1].cue.key).toBe("next");
    voice.events[1].end();
    vi.advanceTimersByTime(voicePolicy.repeatMs - 1);
    expect(voice.events).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(voice.events).toHaveLength(3);
  });

  it("interrupts for countdown and cancellation and neutralizes late callbacks", () => {
    const voice = player();
    voice.update(cue("pose"));
    voice.update(captureVoiceCue(true, true, "countdown"));
    voice.events[0].end();
    expect(voice.events[1].cue.key).toBe("capture:countdown");
    voice.update(captureVoiceCue(true, false, "cancelled"));
    voice.events[1].end();
    expect(voice.events[2].cue.key).toBe("capture:cancelled");
    voice.events[2].end();
    vi.advanceTimersByTime(20_000);
    expect(voice.events).toHaveLength(3);
    expect(voice.output.cancel).toHaveBeenCalledTimes(2);
  });

  it("cancels a stale shutter announcement even when a regular cue replaces it", () => {
    const voice = player();
    voice.update(captureVoiceCue(true, true, "countdown"));
    voice.update(cue("correction"));
    expect(voice.output.cancel).toHaveBeenCalledOnce();
    expect(voice.events).toHaveLength(1);
    vi.advanceTimersByTime(voicePolicy.minimumGapMs);
    expect(voice.events[1].cue.key).toBe("correction");
  });

  it("withdraws a spoken movement when capture preparation takes priority", () => {
    const voice = player();
    voice.update(cue("depth:leftWrist:toward", { cancelOnWithdrawal: true }));
    voice.update(captureVoiceCue(true, true, "holding"));
    expect(voice.output.cancel).toHaveBeenCalledOnce();
    voice.events[0].end();
    vi.advanceTimersByTime(voicePolicy.minimumGapMs);
    expect(voice.events[1].cue.key).toBe("capture:holding");
  });

  it("cleans up delayed playback and treats synthesis errors as fallback", () => {
    const voice = player();
    voice.update(cue("first"));
    voice.update(cue("pending"));
    voice.reset();
    voice.events[0].end();
    vi.advanceTimersByTime(20_000);
    expect(voice.events).toHaveLength(1);
    voice.update(cue("failed"));
    voice.events[1].fail();
    expect(voice.output.failed).toHaveBeenCalledOnce();
    expect(voice.output.cancel).toHaveBeenCalledTimes(2);
  });
});

describe("capture feedback", () => {
  it("only announces a shot when auto shoot actually enters the countdown", () => {
    expect(captureVoiceCue(false, true, "countdown")?.key).toBe("capture:matched");
    expect(captureVoiceCue(true, true, "holding")?.key).toBe("capture:holding");
    expect(captureVoiceCue(true, true, "moving")?.key).toBe("capture:moving");
    expect(captureVoiceCue(true, true, "countdown")?.key).toBe("capture:countdown");
    expect(captureVoiceCue(true, false, undefined, true)?.key).toBe("capture:cancelled");
    expect(captureVoiceCue(true, true, undefined, false, true)?.key).toBe("capture:ready");
    expect(captureVoiceCue(false, false)).toBeUndefined();
  });
});
