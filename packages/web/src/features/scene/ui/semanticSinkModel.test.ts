import { describe, expect, it, vi } from "vitest";

import {
  createSemanticSinkAtPosition,
  normalizeSemanticSinkPosition,
  resolveSemanticSinkEditorSnapshot,
} from "@/features/scene/ui/semanticSinkModel";
import {
  DEFAULT_SEMANTIC_SINK_COLOR,
  toSemanticSinkColorHex,
} from "@/shared/lib/sinks";
import type { SemanticShellSinkDescriptor } from "@/shared/types/forces";

const createSink = (
  overrides: Partial<SemanticShellSinkDescriptor<unknown>> = {},
): SemanticShellSinkDescriptor<unknown> => ({
  id: "semantic-existing",
  position: { x: 1, y: 2, z: 3 },
  queryText: "alpha",
  threshold01: 0.4,
  color: 0xff0000,
  shell: { radius01: 0.2 },
  useEmbeddings: true,
  ...overrides,
});

describe("semantic sink model", () => {
  it("returns fallback editor state when no target is selected", () => {
    const snapshot = resolveSemanticSinkEditorSnapshot(null, [], undefined);

    expect(snapshot).toMatchObject({
      targetId: null,
      sink: null,
      index: -1,
      summary: "",
      queryText: "",
      threshold01: 0.35,
      radius01: 0.08,
      colorValue: DEFAULT_SEMANTIC_SINK_COLOR,
      colorHex: toSemanticSinkColorHex(DEFAULT_SEMANTIC_SINK_COLOR),
      useEmbeddings: false,
      sinkError: undefined,
    });
  });

  it("resolves a selected sink editor snapshot", () => {
    const sink = createSink();
    const snapshot = resolveSemanticSinkEditorSnapshot("semantic-existing", [
      sink,
    ], { message: "Embedding service unavailable" });

    expect(snapshot).toMatchObject({
      targetId: "semantic-existing",
      sink,
      index: 0,
      id: "semantic-existing",
      summary: "alpha",
      queryText: "alpha",
      threshold01: 0.4,
      radius01: 0.2,
      colorValue: 0xff0000,
      colorHex: "0xff0000",
      useEmbeddings: true,
      sinkError: { message: "Embedding service unavailable" },
    });
  });

  it("supports legacy outerRadius01 shell fallback", () => {
    const sink = createSink({
      shell: { outerRadius01: 0.65 } as SemanticShellSinkDescriptor<unknown>["shell"],
    });

    const snapshot = resolveSemanticSinkEditorSnapshot("semantic-existing", [
      sink,
    ]);

    expect(snapshot.radius01).toBe(0.65);
  });

  it("normalizes semantic sink positions like the existing interaction helper", () => {
    expect(
      normalizeSemanticSinkPosition({
        x: 11,
        y: Number.NaN,
        z: Number.NaN,
      }),
    ).toEqual({ x: 11, y: 0, z: 0 });
  });

  it("creates a semantic sink at the normalized position", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);

    const sink = createSemanticSinkAtPosition([createSink()], {
      x: 11,
      y: 22,
      z: Number.NaN,
    });

    expect(sink.id).toBe("semantic-loyw3v28");
    expect(sink.position).toEqual({ x: 11, y: 22, z: 0 });

    vi.restoreAllMocks();
  });
});
