"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createBrowserVoiceController, voiceActivationCue } from "./browser-voice-output";
import type { VoiceCue } from "./voice-controller";

export function useVoiceGuidance() {
  const player = useRef<ReturnType<typeof createBrowserVoiceController>>(null);
  const [enabled, setEnabled] = useState(false);
  const [failed, setFailed] = useState(false);
  const stop = useCallback(() => player.current?.reset(), []);
  const update = useCallback((cue?: VoiceCue) => {
    if (!document.hidden) player.current?.update(cue);
  }, []);

  useEffect(() => {
    window.addEventListener("pagehide", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      document.removeEventListener("visibilitychange", stop);
      stop();
      player.current = null;
    };
  }, [stop]);

  function toggle() {
    setFailed(false);
    if (player.current) {
      stop();
      player.current = null;
      setEnabled(false);
      return;
    }
    function reportFailure() {
      player.current = null;
      setEnabled(false);
      setFailed(true);
    }
    try {
      const speech = window.speechSynthesis;
      const Utterance = window.SpeechSynthesisUtterance;
      if (!speech || typeof speech.speak !== "function" || typeof Utterance !== "function") {
        reportFailure();
        return;
      }
      if (speech.paused) speech.resume();
      const controller = createBrowserVoiceController(speech, Utterance, reportFailure);
      player.current = controller;
      setEnabled(true);
      // The first real utterance must be submitted directly in the tap handler.
      controller.update(voiceActivationCue);
    } catch {
      reportFailure();
    }
  }

  return { enabled, failed, toggle, stop, update };
}
