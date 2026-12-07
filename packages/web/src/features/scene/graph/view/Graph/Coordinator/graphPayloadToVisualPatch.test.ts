import { describe, expect, it } from "vitest";

import {
  edgePayloadToInteractionPatch,
  nodePayloadToInteractionPatch,
} from "./graphPayloadToVisualPatch";

import type {
  NodeAttributesUpdatedPayload,
  EdgeAttributesUpdatedPayload,
} from "@/entities/brain/store";


describe("nodePayloadToInteractionPatch", () => {
  it("stringifies the key", () => {
    const { id } = nodePayloadToInteractionPatch({
      key: 42 as unknown as string,
      attributes: {},
    } as NodeAttributesUpdatedPayload);
    expect(id).toBe("42");
  });

  it("maps present boolean attrs and leaves absent ones undefined", () => {
    const { patch } = nodePayloadToInteractionPatch({
      key: "n1",
      attributes: { isHovered: true, isActive: false },
    } as NodeAttributesUpdatedPayload);
    expect(patch.isHovered).toBe(true);
    expect(patch.isActive).toBe(false);
    expect(patch.isHighlighted).toBeUndefined();
    expect(patch.isPreviewed).toBeUndefined();
    expect(patch.isDimmed).toBeUndefined();
    expect(patch.isHidden).toBeUndefined();
  });

  it("maps active === false to isHidden true and active === true to false", () => {
    expect(
      nodePayloadToInteractionPatch({ key: "n1", attributes: { active: false } } as NodeAttributesUpdatedPayload)
        .patch.isHidden,
    ).toBe(true);
    expect(
      nodePayloadToInteractionPatch({ key: "n1", attributes: { active: true } } as NodeAttributesUpdatedPayload)
        .patch.isHidden,
    ).toBe(false);
  });

  it("leaves isHidden undefined when active is absent", () => {
    expect(
      nodePayloadToInteractionPatch({ key: "n1", attributes: {} } as NodeAttributesUpdatedPayload).patch
        .isHidden,
    ).toBeUndefined();
  });

  it("tolerates a missing attributes object", () => {
    const { patch } = nodePayloadToInteractionPatch({
      key: "n1",
    } as NodeAttributesUpdatedPayload);
    expect(patch.isHovered).toBeUndefined();
  });
});

describe("edgePayloadToInteractionPatch", () => {
  it("decodes edge-relevant flags only", () => {
    const { id, patch } = edgePayloadToInteractionPatch({
      key: "e1",
      attributes: {
        isActive: true,
        isHovered: false,
        isHighlighted: true,
        isPreviewed: false,
        active: false,
      },
    } as EdgeAttributesUpdatedPayload);
    expect(id).toBe("e1");
    expect(patch.isActive).toBe(true);
    expect(patch.isHovered).toBe(false);
    expect(patch.isHighlighted).toBe(true);
    expect(patch.isPreviewed).toBe(false);
    expect(patch.isHidden).toBe(true);
    expect(patch.isDimmed).toBeUndefined();
  });

  it("decodes isPath, and reads a removed flag as false (#231)", () => {
    expect(
      edgePayloadToInteractionPatch({ key: "e1", attributes: { isPath: true } } as EdgeAttributesUpdatedPayload)
        .patch.isPath,
    ).toBe(true);
    expect(
      edgePayloadToInteractionPatch({ key: "e1", attributes: {} } as EdgeAttributesUpdatedPayload).patch.isPath,
    ).toBeUndefined();
    // A removal's `attributes` no longer hold the flag: the event's `name` says what went.
    expect(
      edgePayloadToInteractionPatch({
        type: "remove",
        name: "isPath",
        key: "e1",
        attributes: { isActive: true },
      } as unknown as EdgeAttributesUpdatedPayload).patch,
    ).toMatchObject({ isPath: false, isActive: true });
  });
});
