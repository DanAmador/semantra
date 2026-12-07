import { describe, expect, it } from "vitest";

import { SEGMENTED_PILL_ITEM } from "./segmented-pill";

describe("segmented pill item", () => {
  it("shows the app's focus ring", () => {
    expect(SEGMENTED_PILL_ITEM).toContain("focus-visible:ring-2");
    expect(SEGMENTED_PILL_ITEM).toContain("focus-visible:ring-ring");
  });
});
