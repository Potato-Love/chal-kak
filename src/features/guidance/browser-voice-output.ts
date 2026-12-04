import { createVoiceController, voicePolicy } from "./voice-controller";

export const voiceActivationCue = {
  key: "voice:enabled", text: "음성 안내를 시작합니다.", repeat: false,
} as const;

export function createBrowserVoiceController(
  speech: SpeechSynthesis,
  Utterance: typeof SpeechSynthesisUtterance,
  reportFailure: () => void,
) {
  let active: SpeechSynthesisUtterance | undefined;
  return createVoiceController({
    speak(action, ended, failed) {
      // Read on each utterance. Mobile voice lists can arrive after the first getVoices call.
      const voices = speech.getVoices();
      const korean = voices.filter(voice => /^ko(?:[-_]|$)/i.test(voice.lang));
      const preferred = korean.find(voice => voice.default) ?? korean.find(voice => voice.localService) ?? korean[0];
      const fallback = voices.find(voice => voice.default) ?? voices[0];
      function speak(voice?: SpeechSynthesisVoice, useDefault = false) {
        const utterance = new Utterance(action.text);
        if (voice) utterance.voice = voice;
        if (!useDefault || voice) utterance.lang = voice?.lang || "ko-KR";
        utterance.rate = voicePolicy.rate;
        utterance.pitch = voicePolicy.pitch;
        utterance.volume = voicePolicy.volume;
        active = utterance;
        function finish() {
          if (active !== utterance) return;
          active = undefined;
          ended();
        }
        utterance.onend = finish;
        utterance.onerror = event => {
          if (active !== utterance) return;
          if (event.error === "canceled" || event.error === "interrupted") finish();
          else if (!useDefault && (event.error === "language-unavailable" || event.error === "voice-unavailable")) {
            try { speak(preferred === fallback ? undefined : fallback, true); } catch { failed(); }
          } else failed();
        };
        speech.speak(utterance);
      }
      speak(preferred);
    },
    cancel() {
      active = undefined;
      try { speech.cancel(); } catch { /* Browser speech is best effort. */ }
    },
    failed: reportFailure,
  });
}
