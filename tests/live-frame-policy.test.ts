import { expect, it } from "vitest";
import { frameSubjectStatus, liveFrameAction } from "../src/features/camera/live-frame-policy";

const video = { paused: false, ended: false, readyState: 2, videoWidth: 640, videoHeight: 480 };

it("expires a stalled sample once and resumes on a newly delivered frame", () => {
  expect(liveFrameAction(video, false, 499, true)).toBe("wait");
  expect(liveFrameAction(video, false, 500, true)).toBe("expire");
  expect(liveFrameAction(video, false, 1_000, false)).toBe("wait");
  expect(liveFrameAction(video, true, 1_001, false)).toBe("sample");
});

it("honors sample throttling and expires when the frame is no longer readable", () => {
  expect(liveFrameAction(video, true, 99, true)).toBe("wait");
  expect(liveFrameAction(video, true, 100, true)).toBe("sample");
  expect(liveFrameAction({ ...video, readyState: 1 }, true, 500, true)).toBe("expire");
});

it("does not combine stale or displaced body/face observations", () => {
  const pose = { sourceAt: 200, startedAt: 205, count: 1 };
  const inputs = { pose, evaluatedAt: 500, maxPoseAge: 500, maxFaceAge: 250, requireBody: true } as const;
  expect(frameSubjectStatus({ ...inputs, face: { ...pose, startedAt: 245 }, association: "matched" })).toBe("body-only");
  const face = { sourceAt: 400, startedAt: 410, count: 1 };
  expect(frameSubjectStatus({ ...inputs, face, association: "different" })).toBe("body-only");
  expect(frameSubjectStatus({ ...inputs, face: { ...face, sourceAt: 200 }, association: "different" })).toBe("multiple");
  expect(frameSubjectStatus({ ...inputs, face, association: "matched" })).toBe("paired");
  expect(frameSubjectStatus({ ...inputs, pose: { ...pose, count: 2 }, association: "unconfirmed" })).toBe("multiple");
  expect(frameSubjectStatus({ ...inputs, face, evaluatedAt: 705, association: "matched" })).toBe("expired");
});
