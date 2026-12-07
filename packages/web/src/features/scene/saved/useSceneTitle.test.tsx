// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { useSceneTitle } from "./useSceneTitle";

afterEach(cleanup);

describe("useSceneTitle", () => {
  it("names the tab after the Workspace, and gives the old title back", () => {
    document.title = "Semantra · explore any graph in 3D";
    const { rerender, unmount } = renderHook(({ name }) => useSceneTitle(name), {
      initialProps: { name: "1-Cylinder Engine" as string | null },
    });
    expect(document.title).toBe("1-Cylinder Engine · Semantra");

    rerender({ name: "Bridges" });
    expect(document.title).toBe("Bridges · Semantra");

    unmount();
    expect(document.title).toBe("Semantra · explore any graph in 3D");
  });

  it("leaves the title alone without a name", () => {
    document.title = "Semantra · explore any graph in 3D";
    renderHook(() => useSceneTitle(null));
    expect(document.title).toBe("Semantra · explore any graph in 3D");
  });
});
