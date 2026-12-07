import { create } from "zustand";

/** A sink's semantic-run error; carries the error's `name` alongside the message so
 *  the panel can classify rate-limit/outage without brittle message matching. */
export interface SinkErrorInfo {
  message: string;
  errorName?: string;
}

interface SinkErrorState {
  errorBySinkId: Map<string, SinkErrorInfo>;
  setErrors: (errors: Map<string, SinkErrorInfo>) => void;
}

const areErrorMapsEqual = (
  left: ReadonlyMap<string, SinkErrorInfo>,
  right: ReadonlyMap<string, SinkErrorInfo>,
) => {
  if (left.size !== right.size) return false;
  for (const [key, value] of left) {
    const other = right.get(key);
    if (!other) return false;
    if (other.message !== value.message || other.errorName !== value.errorName) {
      return false;
    }
  }
  return true;
};

export const useSinkErrorStore = create<SinkErrorState>((set) => ({
  errorBySinkId: new Map(),
  setErrors: (errorBySinkId) =>
    set((state) =>
      areErrorMapsEqual(state.errorBySinkId, errorBySinkId)
        ? state
        : { errorBySinkId },
    ),
}));
