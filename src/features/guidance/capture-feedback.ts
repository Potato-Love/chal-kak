import type { VoiceCue } from "./voice-controller";

import type { AutoStopReason } from "../capture/auto-shoot";

export const captureRejectionText: Record<AutoStopReason, string> = {
  movement: "움직임이 계속돼 촬영을 취소했어요. 잠깐만 카메라와 자세를 고정해 주세요.",
  alignment: "자세나 구도가 기준을 벗어났어요. 레퍼런스에 다시 맞춰 주세요.",
  analysis: "비교할 부위를 확인하지 못했어요. 화면 안에 잘 보이게 해 주세요.",
  eyes: "눈 상태를 맞추지 못했어요. 레퍼런스의 눈 상태를 확인해 주세요.",
};

export type CaptureFeedback = "holding" | "moving" | "countdown" | "cancelled" | "settling";

export function captureVoiceCue(
  autoEnabled: boolean, matched: boolean, feedback?: CaptureFeedback, rejected: AutoStopReason | boolean = false, acceptable = false,
): VoiceCue | undefined {
  if (autoEnabled && (rejected || feedback === "cancelled")) {
    return { key: "capture:cancelled", text: captureRejectionText[typeof rejected === "string" ? rejected : "alignment"], interrupt: true, repeat: false };
  }
  if (autoEnabled && feedback === "countdown") {
    return { key: "capture:countdown", text: "좋아요, 찍을게요.", interrupt: true, repeat: false };
  }
  if (!matched || feedback === "settling") return;
  if (autoEnabled && feedback === "moving") {
    return { key: "capture:moving", text: "잠깐만 멈춰 주세요.", repeat: false };
  }
  if (autoEnabled && feedback === "holding") {
    return { key: "capture:holding", text: "좋아요, 그대로 유지해 주세요.", repeat: false };
  }
  if (autoEnabled && acceptable) return { key: "capture:ready", text: "촬영할 수 있어요.", repeat: false };
  return { key: "capture:matched", text: "좋아요, 잘 맞았어요.", repeat: false };
}
