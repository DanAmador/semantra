// Decoders turning raw graph attribute-update payloads into interaction patches for AttributeAccumulator; pure, no accumulator state.
import type {
  NodeInteractionPatch,
  EdgeInteractionPatch,
} from "./visualStateReducer";

import type {
  NodeAttributesUpdatedPayload,
  EdgeAttributesUpdatedPayload,
} from "@/entities/brain/store";

const readBool = (
  attrs: Record<string, unknown>,
  name: string,
): boolean | undefined =>
  name in attrs ? (attrs[name] as boolean | undefined) : undefined;

// A removed flag is no longer in `attributes` (the entity's full set), so the event's `name` says
// it went: it reads as false rather than as unchanged.
const readFlag = (
  payload: NodeAttributesUpdatedPayload | EdgeAttributesUpdatedPayload,
  attrs: Record<string, unknown>,
  name: string,
): boolean | undefined =>
  payload.type === "remove" && payload.name === name
    ? false
    : readBool(attrs, name);

// Maps `active` to `isHidden` (present only when `active` is in the payload; `active === false` means hidden).
const readHidden = (attrs: Record<string, unknown>): boolean | undefined =>
  "active" in attrs
    ? (attrs as { active?: boolean }).active === false
    : undefined;

export const nodePayloadToInteractionPatch = (
  payload: NodeAttributesUpdatedPayload,
): { id: string; patch: NodeInteractionPatch } => {
  const attrs = (payload.attributes ?? {}) as unknown as Record<string, unknown>;
  return {
    id: String(payload.key),
    patch: {
      isHighlighted: readBool(attrs, "isHighlighted"),
      isHovered: readBool(attrs, "isHovered"),
      isPreviewed: readBool(attrs, "isPreviewed"),
      isActive: readBool(attrs, "isActive"),
      isDimmed: readBool(attrs, "isDimmed"),
      isHidden: readHidden(attrs),
      isPathStop: readFlag(payload, attrs, "isPathStop"),
    },
  };
};

export const edgePayloadToInteractionPatch = (
  payload: EdgeAttributesUpdatedPayload,
): { id: string; patch: EdgeInteractionPatch } => {
  const attrs = (payload.attributes ?? {}) as unknown as Record<string, unknown>;
  return {
    id: String(payload.key),
    patch: {
      isHighlighted: readBool(attrs, "isHighlighted"),
      isPreviewed: readBool(attrs, "isPreviewed"),
      isActive: readBool(attrs, "isActive"),
      isHovered: readBool(attrs, "isHovered"),
      isDimmed: readBool(attrs, "isDimmed"),
      isHidden: readHidden(attrs),
      isPath: readFlag(payload, attrs, "isPath"),
    },
  };
};
