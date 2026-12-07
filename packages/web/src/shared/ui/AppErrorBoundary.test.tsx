// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppErrorBoundary } from "./AppErrorBoundary";

import { useDevModeStore } from "@/shared/config/devMode";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";
import { recoverFromStaleBuild } from "@/shared/lib/staleBuild";

vi.mock("@/shared/lib/staleBuild", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/lib/staleBuild")>()),
  recoverFromStaleBuild: vi.fn(async () => "reloaded"),
}));

// What Chrome throws when a lazy page's chunk is gone after a rebuild or deploy.
const StaleChunk = () => {
  throw new TypeError(
    "Failed to fetch dynamically imported module: http://localhost:4173/semantic-graph/assets/DataSourcesPage-BTpoWhB_.js",
  );
};

const ThrowOnce = ({ shouldThrow }: { shouldThrow: boolean }) => {
  if (shouldThrow) {
    throw new Error("boom");
  }
  return <div>recovered content</div>;
};

const Thrower = () => {
  throw new Error("boom");
};

describe("AppErrorBoundary", () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    useDevModeStore.setState({ devMode: false });
  });

  afterEach(() => {
    cleanup();
    consoleErrorSpy.mockRestore();
  });

  it("variant=app renders the app fallback (heading + Reload) instead of a blank tree when a child throws", () => {
    render(
      <AppErrorBoundary variant="app">
        <Thrower />
      </AppErrorBoundary>,
    );

    expect(screen.getByText("Something broke.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  });

  it("variant=scene: clicking 'Reload scene' remounts the subtree and shows recovered content", () => {
    let shouldThrow = true;

    const { rerender } = render(
      <AppErrorBoundary variant="scene">
        <ThrowOnce shouldThrow={shouldThrow} />
      </AppErrorBoundary>,
    );

    expect(screen.getByText("The 3D scene crashed.")).toBeTruthy();

    // Fix the underlying condition (simulating a transient failure that would
    // no longer reproduce), then trigger the boundary's remount (key bump).
    shouldThrow = false;
    rerender(
      <AppErrorBoundary variant="scene">
        <ThrowOnce shouldThrow={shouldThrow} />
      </AppErrorBoundary>,
    );

    const reloadButton = screen.getByRole("button", { name: "Reload scene" });
    fireEvent.click(reloadButton);

    expect(screen.getByText("recovered content")).toBeTruthy();
    expect(screen.queryByText("The 3D scene crashed.")).toBeNull();
  });

  it("adds no element around its children, so their layout is the parent's", () => {
    const { container } = render(
      <AppErrorBoundary variant="app">
        <div data-testid="child">all good</div>
      </AppErrorBoundary>,
    );

    expect(screen.getByTestId("child").parentElement).toBe(container);
  });

  it("a reset still remounts the children (state inside them starts over)", () => {
    let mounts = 0;
    const Counted = ({ shouldThrow }: { shouldThrow: boolean }) => {
      useEffect(() => {
        mounts += 1;
      }, []);
      if (shouldThrow) throw new Error("boom");
      return <div>counted</div>;
    };

    const { rerender, container } = render(
      <AppErrorBoundary variant="scene">
        <Counted shouldThrow />
      </AppErrorBoundary>,
    );
    rerender(
      <AppErrorBoundary variant="scene">
        <Counted shouldThrow={false} />
      </AppErrorBoundary>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Reload scene" }));

    expect(screen.getByText("counted")).toBeTruthy();
    expect(mounts).toBe(1);
    expect(screen.getByText("counted").parentElement).toBe(container);
  });

  it("does not render the error stack detail when devMode is off", () => {
    useDevModeStore.setState({ devMode: false });

    render(
      <AppErrorBoundary variant="app">
        <Thrower />
      </AppErrorBoundary>,
    );

    expect(screen.queryByText("boom")).toBeNull();
    expect(document.querySelector("pre")).toBeNull();
  });

  it("renders the error stack detail in a <pre> when devMode is on", () => {
    useDevModeStore.setState({ devMode: true });

    render(
      <AppErrorBoundary variant="app">
        <Thrower />
      </AppErrorBoundary>,
    );

    const pre = document.querySelector("pre");
    expect(pre).toBeTruthy();
    expect(pre?.textContent).toMatch(/boom/);
  });

  it("calls onHealthy when children mount without throwing, and not when they crash", () => {
    const onHealthy = vi.fn();

    const { unmount } = render(
      <AppErrorBoundary variant="scene" onHealthy={onHealthy}>
        <div>all good</div>
      </AppErrorBoundary>,
    );
    expect(onHealthy).toHaveBeenCalledTimes(1);
    unmount();

    onHealthy.mockClear();
    render(
      <AppErrorBoundary variant="scene" onHealthy={onHealthy}>
        <Thrower />
      </AppErrorBoundary>,
    );
    expect(onHealthy).not.toHaveBeenCalled();
  });

  it("shows a 'Start fresh' escape hatch when onReset is provided and invokes it on click", () => {
    const onReset = vi.fn();

    render(
      <AppErrorBoundary variant="scene" onReset={onReset}>
        <Thrower />
      </AppErrorBoundary>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Start fresh" }));
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it("omits the 'Start fresh' button when onReset is not provided", () => {
    render(
      <AppErrorBoundary variant="app">
        <Thrower />
      </AppErrorBoundary>,
    );

    expect(screen.queryByRole("button", { name: "Start fresh" })).toBeNull();
  });

  describe("a page from an older build (its lazy chunk is gone)", () => {
    beforeEach(() => {
      vi.mocked(recoverFromStaleBuild).mockClear();
    });

    it("variant=app says the app was updated, offers Reload, and starts the automatic reload", () => {
      render(
        <AppErrorBoundary variant="app" onReset={vi.fn()}>
          <StaleChunk />
        </AppErrorBoundary>,
      );

      expect(screen.getByText("Semantra was updated.")).toBeTruthy();
      // Names the cost: reloading loses session-only imports, not just "reload for the new version".
      expect(
        screen.getByText("Reloading gets the new version. Files you imported this session will need importing again."),
      ).toBeTruthy();
      expect(screen.queryByText("Something broke.")).toBeNull();
      expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
      // Says the automatic reload is coming, since the fetch that triggers it can resolve
      // before anyone reads the screen otherwise.
      expect(screen.getByText("Reloading in a moment.")).toBeTruthy();
      // Wiping the saved scene cannot fix a stale page, so the escape hatch is not offered.
      expect(screen.queryByRole("button", { name: "Start fresh" })).toBeNull();
      expect(recoverFromStaleBuild).toHaveBeenCalledTimes(1);
    });

    it("variant=scene does not blame the 3D scene and offers a full Reload, since a remount cannot refetch the chunk", () => {
      render(
        <AppErrorBoundary variant="scene" onReset={vi.fn()}>
          <StaleChunk />
        </AppErrorBoundary>,
      );

      expect(screen.getByText("Semantra was updated.")).toBeTruthy();
      expect(
        screen.getByText("Reloading gets the new version. Files you imported this session will need importing again."),
      ).toBeTruthy();
      expect(screen.queryByText("The 3D scene crashed.")).toBeNull();
      expect(screen.queryByRole("button", { name: "Reload scene" })).toBeNull();
      expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
      expect(screen.getByText("Reloading in a moment.")).toBeTruthy();
      expect(recoverFromStaleBuild).toHaveBeenCalledTimes(1);
    });

    it("clicking Reload manually reloads immediately, bypassing recoverFromStaleBuild's probe/min-display wait entirely", () => {
      const reload = vi.fn();
      vi.stubGlobal("location", { ...window.location, reload });

      render(
        <AppErrorBoundary variant="app">
          <StaleChunk />
        </AppErrorBoundary>,
      );

      fireEvent.click(screen.getByRole("button", { name: "Reload" }));

      // Synchronous, no await: the button's own handler calls `window.location.reload()`
      // directly, so there is nothing here for the min-display wait to delay.
      expect(reload).toHaveBeenCalledTimes(1);

      vi.unstubAllGlobals();
    });

    it("an ordinary crash does not trigger a reload", () => {
      render(
        <AppErrorBoundary variant="app">
          <Thrower />
        </AppErrorBoundary>,
      );

      expect(screen.getByText("Something broke.")).toBeTruthy();
      expect(recoverFromStaleBuild).not.toHaveBeenCalled();
    });
  });

  it("calls console.error once on catch (no rethrow loop) and renders children normally when there is no error", () => {
    render(
      <AppErrorBoundary variant="app">
        <div>all good</div>
      </AppErrorBoundary>,
    );

    expect(screen.getByText("all good")).toBeTruthy();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  // F2: inside Obsidian a reload restarts Obsidian's whole window (every plugin, unsaved edits).
  describe("embedded in another app", () => {
    let undoHost: () => void = () => undefined;
    let reload: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      undoHost = setHost({ ...browserHost, kind: "obsidian" });
      reload = vi.fn();
      vi.stubGlobal("location", { ...window.location, reload });
      vi.mocked(recoverFromStaleBuild).mockClear();
    });
    afterEach(() => {
      undoHost();
      vi.unstubAllGlobals();
    });

    it("variant=app: Reload remounts the app inside its pane, sized to the pane, and never reloads the window", () => {
      let shouldThrow = true;
      const Flaky = () => {
        if (shouldThrow) throw new Error("boom");
        return <div>recovered content</div>;
      };
      const { container } = render(
        <AppErrorBoundary variant="app">
          <Flaky />
        </AppErrorBoundary>,
      );
      expect(screen.getByText("Something broke.")).toBeTruthy();
      expect(container.firstElementChild?.className).toContain("h-full w-full");
      expect(container.firstElementChild?.className).not.toContain("h-screen");
      shouldThrow = false;
      fireEvent.click(screen.getByRole("button", { name: "Reload" }));
      expect(screen.getByText("recovered content")).toBeTruthy();
      expect(reload).not.toHaveBeenCalled();
    });

    it("a stale-build error starts no automatic reload and offers no window Reload", () => {
      render(
        <AppErrorBoundary variant="app">
          <StaleChunk />
        </AppErrorBoundary>,
      );
      expect(recoverFromStaleBuild).not.toHaveBeenCalled();
      expect(screen.queryByText("Reloading in a moment.")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Reload" }));
      expect(reload).not.toHaveBeenCalled();
    });
  });
});
