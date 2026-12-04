import type { VoiceCue } from "./voice-controller";

export type CaptureFeedback = "holding" | "moving" | "countdown" | "cancelled";

export function captureVoiceCue(
  autoEnabled: boolean, matched: boolean, feedback?: CaptureFeedback, rejected = false,
): VoiceCue | undefined {
  if (autoEnabled && (rejected || feedback === "cancelled")) {
    return { key: "capture:cancelled", text: "촬영을 취소했어요. 자세를 조금만 다시 맞춰 주세요.", interrupt: true, repeat: false };
  }
  if (autoEnabled && feedback === "countdown") {
    return { key: "capture:countdown", text: "좋아요, 찍을게요.", interrupt: true, repeat: false };
  }
  if (!matched) return;
  if (autoEnabled && feedback === "moving") {
    return { key: "capture:moving", text: "잠깐만 멈춰 주세요.", repeat: false };
  }
  if (autoEnabled && feedback === "holding") {
    return { key: "capture:holding", text: "좋아요, 그대로 유지해 주세요.", repeat: false };
  }
  return { key: "capture:matched", text: "좋아요, 잘 맞았어요.", repeat: false };
}
