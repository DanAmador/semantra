// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/command-palette/CommandPalette", () => ({
  CommandPaletteContent: () => <div data-testid="palette-stub" />,
}));

import { resolveEmptyStateLayout, SceneEmptyState } from "./SceneEmptyState";

import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useRestoreProgressStore } from "@/features/scene/query-explorer/restoreProgressStore";

/**
 * #61 / audit F03: the first-visit card covered a scene whose queries were still being
 * restored ("the empty state must not render while a restore is pending").
 */
beforeEach(() => {
  useGraphStore.getState().resetScene();
  useRestoreProgressStore.getState().finish();
});

afterEach(() => {
  cleanup();
  useRestoreProgressStore.getState().finish();
});

describe("empty state vs a pending restore (#61)", () => {
  it("the pure layout yields nothing while a restore is pending", () => {
    expect(resolveEmptyStateLayout(false, true)).toBeNull();
    expect(resolveEmptyStateLayout(false, false)).toBe("centered");
  });

  it("does not render the first-visit card while queries are being restored", () => {
    useRestoreProgressStore.getState().start(2);
    const { container } = render(<SceneEmptyState sourceId="" />);
    expect(container.querySelector("[data-empty-state-layout]")).toBeNull();
  });

  it("renders it again once the restore finished and the scene is still empty", () => {
    useRestoreProgressStore.getState().start(1);
    useRestoreProgressStore.getState().finish();
    const { container } = render(<SceneEmptyState sourceId="" />);
    expect(container.querySelector("[data-empty-state-layout]")).not.toBeNull();
  });
});
