import type { CaptureResult } from "../../types/capture";
import type { ReferenceSelection } from "../../types/reference";

export type CaptureSession =
  | { readonly phase: "idle"; readonly attemptId: number }
  | {
      readonly phase: "ready";
      readonly attemptId: number;
      readonly selection: ReferenceSelection;
    }
  | {
      readonly phase: "review";
      readonly attemptId: number;
      readonly selection: ReferenceSelection;
      readonly result: CaptureResult;
    };

export type CaptureSessionAction =
  | { type: "select"; selection: ReferenceSelection }
  | { type: "capture"; attemptId: number; result: CaptureResult }
  | { type: "retake" }
  | { type: "reset" };

export function createCaptureSession(): CaptureSession {
  return { phase: "idle", attemptId: 0 };
}

export function reduceCaptureSession(
  session: CaptureSession,
  action: CaptureSessionAction,
): CaptureSession {
  switch (action.type) {
    case "select":
      return {
        phase: "ready",
        attemptId: session.attemptId + 1,
        selection: action.selection,
      };
    case "capture": {
      const { photo, snapshot } = action.result;
      if (
        session.phase !== "ready" ||
        session.attemptId !== action.attemptId ||
        session.selection.reference.id !== snapshot.referenceId ||
        session.selection.mode !== snapshot.mode
      ) {
        return session;
      }

      return {
        phase: "review",
        attemptId: session.attemptId,
        selection: session.selection,
        result: { photo, snapshot: structuredClone(snapshot) },
      };
    }
    case "retake":
      if (session.phase !== "review") return session;
      return {
        phase: "ready",
        attemptId: session.attemptId + 1,
        selection: session.selection,
      };
    case "reset":
      return { phase: "idle", attemptId: session.attemptId };
  }
}
