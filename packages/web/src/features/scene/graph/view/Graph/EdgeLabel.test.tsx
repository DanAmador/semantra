// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { MeshBasicMaterial } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EdgeLabel } from "./EdgeLabel";

const textProps = vi.hoisted(() => ({ last: null as Record<string, unknown> | null }));

vi.mock("@react-three/drei", () => ({
  Billboard: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  Text: (props: Record<string, unknown>) => {
    textProps.last = props;
    return null;
  },
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  textProps.last = null;
});

describe("EdgeLabel", () => {
  it("is muted text with a paper halo, with no filled box behind it", () => {
    const { container } = render(<EdgeLabel label="parent of" />);
    expect(container.querySelector("mesh")).toBeNull();
    expect(textProps.last).toMatchObject({ fontSize: 14, outlineWidth: "14%" });
    expect(typeof textProps.last?.outlineColor).toBe("string");
  });

  it("frees its text material when it unmounts", () => {
    const material = vi.spyOn(MeshBasicMaterial.prototype, "dispose");
    const { unmount } = render(<EdgeLabel label="parent of" />);
    expect(material).not.toHaveBeenCalled();
    unmount();
    expect(material).toHaveBeenCalledTimes(1);
  });
});
