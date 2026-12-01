import { expect, it } from "vitest";
import { liveFrameAction } from "../src/features/camera/live-frame-policy";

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
