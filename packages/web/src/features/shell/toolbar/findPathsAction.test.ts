import { describe, expect, it } from "vitest";

import { resolveFindPathsAction } from "./findPathsAction";

describe("resolveFindPathsAction", () => {
  it("starts interactive drawing when no nodes are selected", () => {
    expect(resolveFindPathsAction(0)).toBe("interactive-draw");
  });

  it("starts interactive drawing for one selected node", () => {
    expect(resolveFindPathsAction(1)).toBe("interactive-draw");
  });

  it("makes a path Query through the selection when several nodes are selected", () => {
    expect(resolveFindPathsAction(2)).toBe("path-query");
    expect(resolveFindPathsAction(3)).toBe("path-query");
  });
});
