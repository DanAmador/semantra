import type { SinkErrorInfo } from "@/features/scene/graph/simulation/state";

/**
 * Classifies a sink's semantic-run error so a raw `"failed (429)"` never reaches the
 * panel as a bare string: `throttled` (429, countdown + Retry at 0), `unavailable`
 * (5xx, immediate Retry), or `other` (raw diagnostic kept verbatim).
 */
export type SinkErrorKind = "throttled" | "unavailable" | "off" | "other";

export interface SinkErrorPresentation {
  kind: SinkErrorKind;
  /** Text shown to the user (friendly for throttle/outage, raw for `other`). */
  message: string;
}

const THROTTLED_ERROR_NAME = "VectorThrottledError";
const UNAVAILABLE_ERROR_NAME = "VectorUnavailableError";

const RATE_LIMITED_MESSAGE = "Rate-limited by Wikidata's vector service.";
const UNAVAILABLE_MESSAGE = "Similarity service unavailable.";

export const classifySinkError = (
  info: SinkErrorInfo | undefined,
): SinkErrorPresentation | null => {
  if (!info) return null;
  if (info.errorName === THROTTLED_ERROR_NAME) {
    return { kind: "throttled", message: RATE_LIMITED_MESSAGE };
  }
  if (info.errorName === UNAVAILABLE_ERROR_NAME) {
    return { kind: "unavailable", message: UNAVAILABLE_MESSAGE };
  }
  // The person said no to Similar: the notice offers the setting that turns it on.
  if (info.errorName === "SimilarDeclinedError") return { kind: "off", message: info.message };
  return { kind: "other", message: info.message };
};
