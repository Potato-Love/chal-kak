import { describe, expect, it } from "vitest";
import {
  createCaptureSession,
  reduceCaptureSession,
} from "../src/features/session/capture-session";
import type { CaptureResult } from "../src/types/capture";
import type { ReferenceSelection } from "../src/types/reference";

const selection: ReferenceSelection = {
  reference: {
    id: "reference-01",
    analysisVersion: "test",
    pose: { frame: { width: 800, height: 1000 }, landmarks: [{ x: 0.5, y: 0.2 }] },
    composition: {
      centerX: 0.5,
      centerY: 0.5,
      width: 0.5,
      height: 0.8,
      bounds: { left: 0.25, right: 0.75, top: 0.1, bottom: 0.9 },
      margins: { left: 0.25, right: 0.25, top: 0.1, bottom: 0.1 },
    },
  },
  mode: "full-composition",
  selectedAtMs: 1000,
};

function startCapture() {
  return reduceCaptureSession(createCaptureSession(), { type: "select", selection });
}

function capture(attemptId: number) {
  const jointErrors = { leftElbow: 12 };
  const result: CaptureResult = {
    photo: new Blob(["photo"], { type: "image/jpeg" }),
    snapshot: {
      referenceId: selection.reference.id,
      mode: selection.mode,
      capturedAtMs: 2000,
      status: "unavailable",
      pose: { status: "available", result: { matched: false, jointErrors } },
      composition: { status: "unavailable" },
    },
  };
  return { action: { type: "capture" as const, attemptId, result }, jointErrors };
}

describe("capture session", () => {
  it("rejects capture before a reference is selected", () => {
    const idle = createCaptureSession();
    expect(reduceCaptureSession(idle, capture(idle.attemptId).action)).toBe(idle);
  });

  it("keeps the first photo and a copy of its match assessment for Review", () => {
    const ready = startCapture();
    const { action, jointErrors } = capture(ready.attemptId);
    const review = reduceCaptureSession(ready, action);
    jointErrors.leftElbow = 99;

    if (review.phase !== "review") throw new Error("Expected Review after capture");
    expect(review.result.photo).toBe(action.result.photo);
    expect(review.result.snapshot.pose).toEqual({
      status: "available",
      result: { matched: false, jointErrors: { leftElbow: 12 } },
    });
    expect(review.result.snapshot.composition).toEqual({ status: "unavailable" });
    expect(reduceCaptureSession(review, capture(ready.attemptId).action)).toBe(review);
  });

  it("preserves the reference and mode on retake and rejects the previous result", () => {
    const ready = startCapture();
    const previous = capture(ready.attemptId).action;
    const review = reduceCaptureSession(ready, previous);
    const retake = reduceCaptureSession(review, { type: "retake" });

    expect(retake).toEqual({ phase: "ready", attemptId: ready.attemptId + 1, selection });
    expect(reduceCaptureSession(retake, previous)).toBe(retake);
    expect(reduceCaptureSession(retake, capture(retake.attemptId).action).phase).toBe("review");
  });

  it("clears the result on completion and rejects delayed results after reselection", () => {
    const ready = startCapture();
    const previous = capture(ready.attemptId).action;
    const review = reduceCaptureSession(ready, previous);
    const reset = reduceCaptureSession(review, { type: "reset" });
    expect(reset).toEqual({ phase: "idle", attemptId: ready.attemptId });
    expect(reduceCaptureSession(reset, previous)).toBe(reset);
    const reselected = reduceCaptureSession(reset, { type: "select", selection });
    expect(reduceCaptureSession(reselected, previous)).toBe(reselected);
  });

  it("discards the previous photo when the reference changes", () => {
    const ready = startCapture();
    const review = reduceCaptureSession(ready, capture(ready.attemptId).action);
    const nextSelection = {
      ...selection,
      reference: { ...selection.reference, id: "reference-02" },
    };
    const next = reduceCaptureSession(review, { type: "select", selection: nextSelection });

    expect(next).toEqual({
      phase: "ready",
      attemptId: ready.attemptId + 1,
      selection: nextSelection,
    });
    expect(reduceCaptureSession(next, capture(next.attemptId).action)).toBe(next);
  });

  it("rejects a result for a different mode even with the current attempt ID", () => {
    const ready = reduceCaptureSession(createCaptureSession(), {
      type: "select",
      selection: { ...selection, mode: "pose" },
    });
    expect(reduceCaptureSession(ready, capture(ready.attemptId).action)).toBe(ready);
  });
});
