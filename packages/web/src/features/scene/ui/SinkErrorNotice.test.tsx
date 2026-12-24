// @vitest-environment jsdom
import { render, screen, act, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { classifySinkError } from "./semanticSinkErrorState";
import { SinkErrorNotice } from "./SinkErrorNotice";

import { SimilarDeclinedError } from "@/entities/query/lib/importedConnector/hostEmbed";
import { VECTOR_HOST } from "@/entities/query/lib/wikidataVectorClient";
import * as backoffGate from "@/shared/api/backoffGate";
import { queryClient } from "@/shared/api/queryClient";
import { getHost, setHost } from "@/shared/host/currentHost";

describe("SinkErrorNotice (sink retry countdown)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    backoffGate.clearBackoffGateForTest();
  });

  afterEach(() => {
    cleanup();
    backoffGate.clearBackoffGateForTest();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const throttledError = classifySinkError({
    message: "raw throttle message",
    errorName: "VectorThrottledError",
  });

  it("shows a live countdown, a disabled Retry, and never leaks the raw 429 string", () => {
    // Publish a 5s cooldown on the vector host (as the client's report() would).
    backoffGate.report(VECTOR_HOST, 5000, "429");

    render(<SinkErrorNotice error={throttledError} />);

    // Friendly message, not the raw diagnostic.
    expect(screen.getByText(/Rate-limited by Wikidata's vector service\./)).toBeTruthy();
    expect(screen.queryByText(/failed \(429\)/)).toBeNull();
    expect(screen.queryByText(/raw throttle message/)).toBeNull();

    // Countdown is ticking and Retry is disabled while it runs.
    expect(screen.getByText(/Retry in 5s\./)).toBeTruthy();
    const retry = screen.getByRole("button", { name: /retry/i }) as HTMLButtonElement;
    expect(retry.disabled).toBe(true);

    // Advance ~1s → countdown ticks down.
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText(/Retry in 4s\./)).toBeTruthy();
  });

  it("enables Retry once the cooldown elapses and re-runs via the sink query invalidation", () => {
    const invalidateSpy = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);

    backoffGate.report(VECTOR_HOST, 5000, "429");
    render(<SinkErrorNotice error={throttledError} />);

    const retryBefore = screen.getByRole("button", { name: /retry/i }) as HTMLButtonElement;
    expect(retryBefore.disabled).toBe(true);

    // Elapse the full cooldown.
    act(() => {
      vi.advanceTimersByTime(5000);
    });

    const retryAfter = screen.getByRole("button", { name: /retry/i }) as HTMLButtonElement;
    expect(retryAfter.disabled).toBe(false);
    // No countdown suffix once clear.
    expect(screen.queryByText(/Retry in/)).toBeNull();

    act(() => {
      retryAfter.click();
    });

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["sink-embeddings"] });
  });

  it("gives a no to Similar the button that opens the host's setting", () => {
    const openSettings = vi.fn();
    const stop = setHost({ ...getHost(), similar: { mode: () => "off", openSettings } });
    const error = new SimilarDeclinedError();
    render(<SinkErrorNotice error={classifySinkError({ message: error.message, errorName: error.name })} />);
    screen.getByRole("button", { name: "Open settings" }).click();
    expect(openSettings).toHaveBeenCalledOnce();
    stop();
  });
});
