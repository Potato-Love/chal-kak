"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { CameraPreview } from "@/features/camera/components/camera-preview";
import { useCaptureSession } from "@/features/session/capture-session-provider";

export default function CameraPage() {
  const { session, dispatch } = useCaptureSession();
  const router = useRouter();

  useEffect(() => {
    if (session.phase === "review") router.replace("/review");
    if (session.phase === "idle") router.replace("/");
  }, [session.phase, router]);

  if (session.phase !== "ready") return null;
  return (
    <CameraPreview
      key={session.attemptId}
      selection={session.selection}
      onModeChange={mode => dispatch({ type: "change-mode", mode })}
      onFaceSettingsChange={settings => dispatch({ type: "change-face-settings", settings })}
      onCapture={result => dispatch({ type: "capture", attemptId: session.attemptId, result })}
    />
  );
}
