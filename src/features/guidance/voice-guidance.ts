"use client";

import { useEffect, useEffectEvent } from "react";

export function useVoiceGuidance(text: string | undefined, onFailure: () => void) {
  const reportFailure = useEffectEvent(onFailure);
  useEffect(() => {
    const speech = window.speechSynthesis;
    if (!text || document.hidden) return;
    if (!speech || typeof SpeechSynthesisUtterance !== "function") {
      reportFailure();
      return;
    }

    function stop() {
      speech.cancel();
    }
    function onVisibilityChange() {
      if (document.hidden) stop();
    }

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "ko-KR";
    utterance.onerror = event => {
      if (event.error !== "canceled" && event.error !== "interrupted") reportFailure();
    };
    try {
      speech.speak(utterance);
    } catch {
      reportFailure();
      return;
    }
    window.addEventListener("pagehide", stop);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      utterance.onerror = null;
      window.removeEventListener("pagehide", stop);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      stop();
    };
  }, [text]);
}
