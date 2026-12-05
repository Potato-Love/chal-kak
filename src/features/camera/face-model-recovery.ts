const retryDelayMs = 350;
const maxRetries = 2;

/** Require consecutive valid inferences before treating a replacement as healthy. */
export function createFaceModelRecovery() {
  let retries = 0;
  let successes = 0;
  return {
    retryDelay() {
      successes = 0;
      if (retries >= maxRetries) return;
      retries++;
      return retryDelayMs;
    },
    inferred() {
      if (retries > 0 && ++successes >= 3) {
        retries = 0;
        successes = 0;
      }
    },
  };
}
