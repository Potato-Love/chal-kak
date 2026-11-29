"use client";

import { createContext, useContext, useReducer, type Dispatch, type ReactNode } from "react";
import { createCaptureSession, reduceCaptureSession, type CaptureSession, type CaptureSessionAction } from "./capture-session";

const SessionContext = createContext<{
  session: CaptureSession;
  dispatch: Dispatch<CaptureSessionAction>;
} | null>(null);

export function CaptureSessionProvider({ children }: { children: ReactNode }) {
  const [session, dispatch] = useReducer(reduceCaptureSession, undefined, createCaptureSession);
  return <SessionContext.Provider value={{ session, dispatch }}>{children}</SessionContext.Provider>;
}

export function useCaptureSession() {
  const context = useContext(SessionContext);
  if (!context) throw new Error("CaptureSessionProvider is missing");
  return context;
}
