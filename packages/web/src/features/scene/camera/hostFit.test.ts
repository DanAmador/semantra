import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { frameArrival } from "@/features/scene/camera/arrivalFraming";
import { HOST_FIT_SETTLE_MS, watchHostFit } from "@/features/scene/camera/hostFit";
import { useSceneObstructionsStore } from "@/features/shell/obstructions/sceneObstructions";
import { getHost } from "@/shared/host/currentHost";

vi.mock("@/features/scene/camera/arrivalFraming", () => ({ frameArrival: vi.fn(() => () => {}) }));
vi.mock("@/shared/host/currentHost", () => ({ getHost: vi.fn() }));

const resize = (width: number, height = 800) =>
  useSceneObstructionsStore.getState().setObstructions({ width, height, top: 0, bottom: height, rightDock: null });

describe("watchHostFit", () => {
  let stop: () => void = () => {};
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(getHost).mockReturnValue({ preferredLayout: "thin" } as ReturnType<typeof getHost>);
    useSceneObstructionsStore.getState().setObstructions(null);
    vi.mocked(frameArrival).mockClear();
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it("frames on the first measure and after a big change of size, not after a nudge", () => {
    stop = watchHostFit();
    resize(300);
    vi.advanceTimersByTime(HOST_FIT_SETTLE_MS);
    expect(frameArrival).toHaveBeenCalledTimes(1);
    resize(340);
    vi.advanceTimersByTime(HOST_FIT_SETTLE_MS);
    expect(frameArrival).toHaveBeenCalledTimes(1);
    resize(900);
    vi.advanceTimersByTime(HOST_FIT_SETTLE_MS);
    expect(frameArrival).toHaveBeenCalledTimes(2);
  });

  it("leaves the camera alone in the web app", () => {
    vi.mocked(getHost).mockReturnValue({} as ReturnType<typeof getHost>);
    stop = watchHostFit();
    resize(300);
    resize(900);
    vi.advanceTimersByTime(HOST_FIT_SETTLE_MS);
    expect(frameArrival).not.toHaveBeenCalled();
  });
});
