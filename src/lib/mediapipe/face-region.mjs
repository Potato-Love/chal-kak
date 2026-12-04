export const faceCropResolution = 192;

export function normalizeFaceLandmarks(landmarks) {
  // Face Landmarker 1.0.1 fills the unused visibility field with zero for the entire mesh.
  const hasVisibilitySentinel = landmarks.length === 478 && landmarks.every(point => point.visibility === 0);
  return hasVisibilitySentinel ? landmarks.map(point => ({ ...point, visibility: undefined })) : landmarks;
}

// Identical pose-derived region for client and isolated publication analysis.
export function faceSubject({ landmarks, frame }) {
  const [nose, leftEye, rightEye] = [landmarks[0], landmarks[2], landmarks[5]];
  if (![nose, leftEye, rightEye].every(point => point &&
    point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1 &&
    (point.visibility ?? 1) >= 0.65 && (point.presence ?? 1) >= 0.45)) return;
  const { width, height } = frame;
  const eyeGap = Math.hypot((leftEye.x - rightEye.x) * width, (leftEye.y - rightEye.y) * height);
  if (!Number.isFinite(eyeGap) || eyeGap < 10 || nose.x <= 0 || nose.x >= 1 ||
      nose.y <= 0 || nose.y >= 1 || Math.min(width, height) < 64) return;
  return {
    x: nose.x * width, y: nose.y * height, eyeGap, width, height,
    eyeX: (leftEye.x + rightEye.x) * width / 2,
    eyeY: (leftEye.y + rightEye.y) * height / 2,
  };
}

export function faceDetectionCrop(pose, minimumSide = 92) {
  const subject = faceSubject(pose);
  if (!subject) return;
  const { x, y, width, height, eyeGap } = subject;
  const size = Math.min(width, height, Math.max(minimumSide, 5 * eyeGap));
  return {
    x: Math.max(0, Math.min(width - size, x - size / 2)),
    y: Math.max(0, Math.min(height - size, y - size * 0.55)),
    size,
  };
}

export function mapCroppedFaceLandmarks(landmarks, frame, crop) {
  return landmarks.map(point => ({
    ...point,
    x: (crop.x + point.x * crop.size) / frame.width,
    y: (crop.y + point.y * crop.size) / frame.height,
  }));
}
