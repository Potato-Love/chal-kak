"use client";

import { createContext, useContext, useEffect, useReducer, useRef, useState, type Dispatch, type ReactNode } from "react";
import { useAccount, type Account } from "../auth/use-account";
import { recordReferenceUsage } from "../reference/reference-relations";
import { canOpenCaptureSession, createCaptureSession, reduceCaptureSession, type CaptureSession, type CaptureSessionAction } from "./capture-session";

const SessionContext = createContext<{
  session: CaptureSession;
  dispatch: Dispatch<CaptureSessionAction>;
  account: Account;
  guestReviewSignInAttempt?: number;
  usageRecordingFailed: boolean;
} | null>(null);

export function CaptureSessionProvider({ children }: { children: ReactNode }) {
  const [session, dispatch] = useReducer(reduceCaptureSession, undefined, createCaptureSession);
  const account = useAccount();
  const recordedAttempt = useRef<number | undefined>(undefined);
  const [failedUsageAttempt, setFailedUsageAttempt] = useState<number>();
  const ownerId = account.status === "signed-in" ? account.id : undefined;
  const canOpen = canOpenCaptureSession(session, ownerId);
  const guestReviewSignInAttempt = session.phase === "review" && session.guestSignInPending
    ? session.attemptId : undefined;
  const discard = !canOpen && account.status !== "checking" && guestReviewSignInAttempt === undefined;
  useEffect(() => {
    if (discard) dispatch({ type: "discard-account-session", attemptId: session.attemptId });
  }, [discard, session.attemptId]);
  useEffect(() => {
    if (!canOpen || session.phase !== "review" || session.guestSignInPending || !session.selection.relation ||
      recordedAttempt.current === session.attemptId) return;
    recordedAttempt.current = session.attemptId;
    void recordReferenceUsage(session.selection.relation, session.result.snapshot.capturedAtMs, session.ownerId)
      .catch(() => {
        if (recordedAttempt.current === session.attemptId) setFailedUsageAttempt(session.attemptId);
      });
  }, [canOpen, session]);
  return (
    <SessionContext.Provider value={{
      session: canOpen ? session : { phase: "idle", attemptId: session.attemptId },
      dispatch, account, guestReviewSignInAttempt,
      usageRecordingFailed: canOpen && session.phase === "review" && session.attemptId === failedUsageAttempt,
    }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useCaptureSession() {
  const context = useContext(SessionContext);
  if (!context) throw new Error("CaptureSessionProvider is missing");
  return context;
}
