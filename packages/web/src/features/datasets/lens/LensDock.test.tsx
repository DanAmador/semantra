// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { LensDock } from "./LensDock";
import type { LensKind, LensLayout, ResolvedLensFocus } from "./lensModel";

import type { DatasetRowModel } from "@/features/datasets/drawer/datasetRows";

const kind: LensKind = { sourceId: "s1", key: "Person", name: "Person", count: 3, x: 0, y: 0, r: 10 };
const layout: LensLayout = {
  datasets: [{ sourceId: "s1", name: "People", tone: "#888", kinds: [kind] }],
  arrows: [],
  scale: 1,
  frame: { x: 0, y: 0, width: 400, height: 300 },
};
const resolved: ResolvedLensFocus = { type: "kind", focus: { sourceId: "s1", type: "kind", key: "Person" }, kind };
const row: DatasetRowModel = {
  sourceId: "s1",
  name: "People",
  type: "Live",
  tone: "#888",
  nodeCount: 3,
  linkCount: 0,
  loadQueryId: null,
  loadEnabled: true,
  datasetId: null,
};

afterEach(cleanup);

describe("LensDock", () => {
  // #240: its hooks once sat after `if (!view) return null`, so a dock whose Dataset row arrived
  // on a later render called more hooks than before and React threw.
  it("opens once its Dataset row arrives, without changing its hook order", () => {
    const { rerender, container } = render(
      <LensDock layout={layout} resolved={resolved} rows={[]} onClosed={() => {}} />,
    );
    expect(container.innerHTML).toBe("");

    expect(() =>
      rerender(<LensDock layout={layout} resolved={resolved} rows={[row]} onClosed={() => {}} />),
    ).not.toThrow();
    expect(screen.getByText("Person")).toBeTruthy();
  });
});
