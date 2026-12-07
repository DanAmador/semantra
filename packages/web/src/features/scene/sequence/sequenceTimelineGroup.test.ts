import { describe, expect, it } from "vitest";

import { SEQUENCE_TIMELINE_GROUP_ID } from "./sequenceTimelineGroup";

describe("SEQUENCE_TIMELINE_GROUP_ID", () => {
  it("is the legacy id a saved Workspace kept the timeline's collapse under, which hydrate reads", () => {
    expect(SEQUENCE_TIMELINE_GROUP_ID).toBe("sequence-timeline");
  });
});
