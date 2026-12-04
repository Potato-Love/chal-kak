import { describe, expect, it, vi } from "vitest";
import { createBrowserVoiceController, voiceActivationCue } from "../src/features/guidance/browser-voice-output";
import { voicePolicy } from "../src/features/guidance/voice-controller";

function setup() {
  class Utterance {
    lang = "";
    voice?: SpeechSynthesisVoice;
    onend?: () => void;
    onerror?: (event: { error: string }) => void;
    constructor(readonly text: string) {}
  }
  const voices: SpeechSynthesisVoice[] = [];
  const spoken: Utterance[] = [];
  const speech = {
    getVoices: () => voices,
    speak: vi.fn((utterance: Utterance) => spoken.push(utterance)),
    cancel: vi.fn(),
  };
  const failed = vi.fn();
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const controller = createBrowserVoiceController(speech as unknown as SpeechSynthesis,
    Utterance as unknown as typeof SpeechSynthesisUtterance, failed);
  return { controller, speech, spoken, voices, failed, advance: () => { now += voicePolicy.minimumGapMs; } };
}

describe("browser voice playback", () => {
  it("submits the activation utterance synchronously and uses a Korean voice that loads later", () => {
    const { controller, spoken, voices, advance } = setup();
    try {
      controller.update(voiceActivationCue);
      expect(spoken[0]).toMatchObject({ text: voiceActivationCue.text, lang: "ko-KR" });
      spoken[0].onend?.();
      const voice = { lang: "ko-KR", localService: true } as SpeechSynthesisVoice;
      voices.push(voice);
      advance();
      controller.update({ key: "next", text: "왼팔을 올려 주세요." });
      expect(spoken[1]).toMatchObject({ voice });
    } finally {
      controller.reset();
      vi.restoreAllMocks();
    }
  });

  it("tries browser default once when Korean speech is unavailable", () => {
    const { controller, spoken, failed } = setup();
    try {
      controller.update(voiceActivationCue);
      spoken[0].onerror?.({ error: "language-unavailable" });
      expect(spoken[1].lang).toBe("");
      spoken[1].onerror?.({ error: "language-unavailable" });
      expect(failed).toHaveBeenCalledOnce();
    } finally {
      controller.reset();
      vi.restoreAllMocks();
    }
  });

  it("ignores late voice errors after playback is stopped", () => {
    const { controller, spoken } = setup();
    try {
      controller.update(voiceActivationCue);
      controller.reset();
      spoken[0].onerror?.({ error: "voice-unavailable" });
      expect(spoken).toHaveLength(1);
    } finally {
      controller.reset();
      vi.restoreAllMocks();
    }
  });
});
