"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import { createVoiceController, voicePolicy, type VoiceCue } from "./voice-controller";

function koreanVoice(voices: SpeechSynthesisVoice[]) {
  const korean = voices.filter(voice => /^ko(?:[-_]|$)/i.test(voice.lang));
  return korean.find(voice => voice.default) ?? korean.find(voice => voice.localService) ?? korean[0];
}

export function useVoiceGuidance(enabled: boolean, cue: VoiceCue | undefined, onFailure: () => void, mirror: boolean) {
  const reportFailure = useEffectEvent(onFailure);
  const player = useRef<ReturnType<typeof createVoiceController>>(null);

  useEffect(() => {
    if (!enabled) return;
    const speech = window.speechSynthesis;
    if (!speech || typeof SpeechSynthesisUtterance !== "function") {
      reportFailure();
      return;
    }
    let voice = koreanVoice(speech.getVoices());
    const refreshVoices = () => { voice = koreanVoice(speech.getVoices()); };
    const controller = createVoiceController({
      speak(action, ended, failed) {
        const utterance = new SpeechSynthesisUtterance(action.text);
        utterance.lang = "ko-KR";
        if (voice) utterance.voice = voice;
        utterance.rate = voicePolicy.rate;
        utterance.pitch = voicePolicy.pitch;
        utterance.volume = voicePolicy.volume;
        utterance.onend = ended;
        utterance.onerror = event => {
          if (event.error === "canceled" || event.error === "interrupted") ended();
          else failed();
        };
        speech.speak(utterance);
      },
      cancel: () => { try { speech.cancel(); } catch { /* Browser speech is best effort. */ } },
      failed: () => reportFailure(),
    });
    player.current = controller;
    speech.addEventListener("voiceschanged", refreshVoices);
    const reset = () => controller.reset();
    window.addEventListener("pagehide", reset);
    document.addEventListener("visibilitychange", reset);
    return () => {
      player.current = null;
      speech.removeEventListener("voiceschanged", refreshVoices);
      window.removeEventListener("pagehide", reset);
      document.removeEventListener("visibilitychange", reset);
      reset();
    };
  }, [enabled, mirror]);

  useEffect(() => {
    if (enabled && !document.hidden) player.current?.update(cue);
  }, [enabled, cue, mirror]);
}
