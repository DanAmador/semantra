import { describe, expect, it } from "vitest";

import { displayNodeId, isDisplayableTag } from "./nodeIdDisplay";

describe("node id display (audit M8)", () => {
  it("reduces a uuid:externalId node id to the external id", () => {
    expect(displayNodeId("0123b006-e916-44c8-b143-b96cfcba399e:Q30")).toBe("Q30");
  });
  it("returns null for a bare uuid (nothing displayable)", () => {
    expect(displayNodeId("0123b006-e916-44c8-b143-b96cfcba399e")).toBeNull();
  });
  it("passes through non-uuid ids", () => {
    expect(displayNodeId("wd:Q30")).toBe("wd:Q30");
  });
  it("filters uuid tags, keeps real tags", () => {
    expect(isDisplayableTag("0123b006-e916-44c8-b143-b96cfcba399e")).toBe(false);
    expect(isDisplayableTag("country")).toBe(true);
  });
});
