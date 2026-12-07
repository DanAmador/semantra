// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// M6 (`.scratch/launch/audit/graph-ux-audit.md`): the toast stack sits in the
// same bottom-left corner as the scene's gesture hint, and used to land on
// top of it. Mocking the underlying `sonner` package (rather than rendering
// its real toast DOM, which needs a ResizeObserver and an active toast to
// mount anything) lets this test see exactly what config reaches it.
const capturedProps = vi.hoisted(() => ({ current: undefined as Record<string, unknown> | undefined }));
vi.mock("sonner", () => ({
  Toaster: (props: Record<string, unknown>) => {
    capturedProps.current = props;
    return null;
  },
}));

describe("Toaster (#110 M6)", () => {
  afterEach(() => {
    cleanup();
    capturedProps.current = undefined;
  });

  it("offsets the bottom edge clear of the gesture hint, without moving the other corners", async () => {
    const { Toaster, TOAST_BOTTOM_OFFSET_PX } = await import("./sonner");
    render(<Toaster />);

    expect(capturedProps.current?.position).toBe("bottom-left");
    expect(capturedProps.current?.offset).toEqual({ bottom: TOAST_BOTTOM_OFFSET_PX });
  });

  it("keeps the existing duration and close button behavior (regression guard)", async () => {
    const { Toaster } = await import("./sonner");
    render(<Toaster />);

    expect(capturedProps.current?.duration).toBe(5000);
    expect(capturedProps.current?.closeButton).toBe(true);
  });

  it("wears the page's theme, light or dark (#131), and follows a switch", async () => {
    const { act } = await import("@testing-library/react");
    const { useThemeStore } = await import("@/shared/lib/theme/themeStore");
    const { Toaster } = await import("./sonner");
    useThemeStore.getState().setPreference("light");
    render(<Toaster />);
    expect(capturedProps.current?.theme).toBe("light");
    act(() => useThemeStore.getState().setPreference("dark"));
    expect(capturedProps.current?.theme).toBe("dark");
    act(() => useThemeStore.getState().setPreference("system"));
  });

  it("sits on the toast layer, above a dialog (#245)", async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const config = require("../../../../tailwind.config.cjs");
    const layers = config.semantraLayers as Record<string, number>;
    expect(Object.keys(layers)).toEqual(["content", "chrome", "panel", "modal", "popover", "toast"]);
    const order = Object.values(layers);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // The dialog primitives still say z-50, which is the modal layer.
    expect(layers.modal).toBe(50);
    expect(layers.toast).toBeGreaterThan(layers.modal);
    expect(config.theme.extend.zIndex.toast).toBe("var(--z-toast)");

    const { Toaster } = await import("./sonner");
    render(<Toaster />);
    expect((capturedProps.current?.style as { zIndex: string }).zIndex).toBe("var(--z-toast)");
  });
});
