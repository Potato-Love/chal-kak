export async function createPoseLandmarker(runningMode: "IMAGE" | "VIDEO", numPoses: number) {
  const { FilesetResolver, PoseLandmarker } = await import("@mediapipe/tasks-vision");
  const files = await FilesetResolver.forVisionTasks("/mediapipe");
  return PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: "/models/pose_landmarker_full.task" },
    runningMode,
    numPoses,
  });
}
