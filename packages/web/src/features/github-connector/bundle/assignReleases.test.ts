import { describe, expect, it } from "vitest";

import { assignPullToRelease, type ReleaseWindow } from "./assignReleases";

const windows: ReleaseWindow[] = [
  // The oldest fetched release has nothing to compare against, so it falls back to dates.
  { releaseId: "release:v1.0.0", releaseOrder: 1, commitShas: null, publishedAt: "2026-01-10T10:00:00Z" },
  { releaseId: "release:v1.1.0", releaseOrder: 2, commitShas: new Set(["m2", "m3"]), publishedAt: "2026-02-10T10:00:00Z" },
  { releaseId: "release:v1.2.0", releaseOrder: 3, commitShas: new Set(["m4"]), publishedAt: "2026-03-10T10:00:00Z" },
];

describe("assignPullToRelease", () => {
  it("places a pull exactly by its merge commit", () => {
    expect(assignPullToRelease({ mergeCommit: "m4", mergedAt: "2026-02-01T10:00:00Z" }, windows)).toEqual({
      releaseId: "release:v1.2.0",
      releaseOrder: 3,
    });
    expect(assignPullToRelease({ mergeCommit: "m3", mergedAt: "2026-02-03T10:00:00Z" }, windows)).toEqual({
      releaseId: "release:v1.1.0",
      releaseOrder: 2,
    });
  });

  it("falls back to dates for the oldest release", () => {
    expect(assignPullToRelease({ mergeCommit: "m1", mergedAt: "2026-01-05T10:00:00Z" }, windows)).toEqual({
      releaseId: "release:v1.0.0",
      releaseOrder: 1,
    });
    expect(assignPullToRelease({ mergeCommit: "m1", mergedAt: "2026-01-10T10:00:00Z" }, windows)).toEqual({
      releaseId: "release:v1.0.0",
      releaseOrder: 1,
    });
  });

  it("lets an earlier window take a pull before a later date fallback", () => {
    const mixed: ReleaseWindow[] = [
      { releaseId: "release:a", releaseOrder: 1, commitShas: new Set(["x"]), publishedAt: "2026-01-10T10:00:00Z" },
      { releaseId: "release:b", releaseOrder: 2, commitShas: null, publishedAt: "2026-02-10T10:00:00Z" },
    ];
    expect(assignPullToRelease({ mergeCommit: "x", mergedAt: "2026-01-05T10:00:00Z" }, mixed)?.releaseId).toBe("release:a");
    expect(assignPullToRelease({ mergeCommit: "y", mergedAt: "2026-01-05T10:00:00Z" }, mixed)?.releaseId).toBe("release:b");
  });

  it("places a pull without a merge commit by date, in every window", () => {
    expect(assignPullToRelease({ mergeCommit: "", mergedAt: "2026-01-05T10:00:00Z" }, windows)?.releaseId).toBe(
      "release:v1.0.0",
    );
    expect(assignPullToRelease({ mergeCommit: "", mergedAt: "2026-02-10T10:00:00Z" }, windows)?.releaseId).toBe(
      "release:v1.1.0",
    );
    expect(assignPullToRelease({ mergeCommit: "", mergedAt: "2026-02-11T10:00:00Z" }, windows)).toEqual({
      releaseId: "release:v1.2.0",
      releaseOrder: 3,
    });
    expect(assignPullToRelease({ mergeCommit: "", mergedAt: "2026-04-01T10:00:00Z" }, windows)).toBeNull();
  });

  it("is unreleased when merged after the newest release", () => {
    expect(assignPullToRelease({ mergeCommit: "m9", mergedAt: "2026-04-01T10:00:00Z" }, windows)).toBeNull();
  });

  it("is unreleased when a date fallback window has no publish date", () => {
    const undated: ReleaseWindow[] = [{ releaseId: "release:a", releaseOrder: 1, commitShas: null }];
    expect(assignPullToRelease({ mergeCommit: "x", mergedAt: "2026-01-05T10:00:00Z" }, undated)).toBeNull();
  });

  it("is unreleased when there are no releases", () => {
    expect(assignPullToRelease({ mergeCommit: "x", mergedAt: "2026-01-05T10:00:00Z" }, [])).toBeNull();
  });
});
