import type { Landmark } from "../../types/pose";

export type PublicationBrowserResult =
  | { width: number; height: number; landmarks: Landmark[][] }
  | { invalidImage: true }
  | { runtimeError: true };

export function runPublicationBrowser(
  image: Uint8Array,
  options: { executablePath?: string; deadline: AbortSignal; timeout: number },
): Promise<PublicationBrowserResult>;
