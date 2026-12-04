import type { CaptureMode, CaptureResult } from "../../types/capture";
import type { FaceComparisonSettings } from "../../types/face";
import { faceComparisonSettings } from "../guidance/adaptive-match";
import type { ReferenceSelection } from "../../types/reference";

export type CaptureSession =
  | { readonly phase: "idle"; readonly attemptId: number }
  | {
      readonly phase: "ready";
      readonly attemptId: number;
      readonly selection: ReferenceSelection;
      readonly ownerId?: string;
    }
  | {
      readonly phase: "review";
      readonly attemptId: number;
      readonly selection: ReferenceSelection;
      readonly ownerId?: string;
      readonly result: CaptureResult;
      readonly guestSignInPending?: boolean;
    };

export type CaptureSessionAction =
  | { type: "select"; selection: ReferenceSelection; ownerId?: string }
  | { type: "change-mode"; mode: CaptureMode }
  | { type: "change-face-settings"; settings: FaceComparisonSettings }
  | { type: "discard-account-session"; attemptId: number }
  | { type: "begin-guest-review-sign-in"; attemptId: number }
  | { type: "claim-guest-review"; attemptId: number; ownerId: string }
  | { type: "capture"; attemptId: number; result: CaptureResult }
  | { type: "retake" }
  | { type: "reset" };

export function createCaptureSession(): CaptureSession {
  return { phase: "idle", attemptId: 0 };
}

export function canOpenCaptureSession(session: CaptureSession, ownerId?: string) {
  return session.phase === "idle" || session.ownerId === ownerId;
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
        ownerId: action.ownerId,
      };
    case "discard-account-session":
      return session.phase !== "idle" && session.attemptId === action.attemptId
        ? { phase: "idle", attemptId: session.attemptId } : session;
    case "begin-guest-review-sign-in":
      return session.phase === "review" && session.attemptId === action.attemptId && !session.ownerId
        ? { ...session, guestSignInPending: true } : session;
    case "claim-guest-review":
      if (session.phase !== "review" || session.attemptId !== action.attemptId ||
          session.ownerId || !session.guestSignInPending) return session;
      return { ...session, ownerId: action.ownerId, guestSignInPending: false };
    case "change-mode":
      return session.phase === "ready" && session.selection.mode !== action.mode
        ? { ...session, selection: { ...session.selection, mode: action.mode } } : session;
    case "change-face-settings": {
      if (session.phase !== "ready") return session;
      const selection = { ...session.selection, faceSettings: action.settings };
      const settings = faceComparisonSettings(selection);
      const previous = faceComparisonSettings(session.selection);
      return settings.direction === previous.direction && settings.eyes === previous.eyes ? session :
        { ...session, selection: { ...selection, faceSettings: settings } };
    }
    case "capture": {
      const { photo, snapshot } = action.result;
      if (
        session.phase !== "ready" ||
        session.attemptId !== action.attemptId ||
        session.selection.reference.id !== snapshot.referenceId ||
        session.selection.mode !== snapshot.mode ||
        !photo.size || photo.type !== "image/jpeg"
      ) {
        return session;
      }

      if (session.selection.reference.face) {
        const settings = faceComparisonSettings(session.selection);
        if (!snapshot.face || snapshot.face.settings.direction !== settings.direction || snapshot.face.settings.eyes !== settings.eyes) {
          return session;
        }
      }
      return {
        phase: "review",
        attemptId: session.attemptId,
        selection: session.selection,
        ownerId: session.ownerId,
        result: { photo, snapshot: structuredClone(snapshot) },
      };
    }
    case "retake":
      if (session.phase !== "review") return session;
      return {
        phase: "ready",
        attemptId: session.attemptId + 1,
        selection: session.selection,
        ownerId: session.ownerId,
      };
    case "reset":
      return { phase: "idle", attemptId: session.attemptId };
  }
}
