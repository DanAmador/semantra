import type { ReactNode } from "react";

import { EFFECT_LABEL } from "../queryOptions";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import {
  all,
  byKind,
  type EditableAction,
} from "@/entities/query/model/derivedQuery";


/**
 * A registry of self-describing query "kinds": each descriptor declares its
 * inputs, how to build a `QueryCommand`, and how to preview it, so adding a new
 * authorable query is a single entry here with no UI changes.
 */
export type ComposerFieldKind =
  | "kind"
  | "effect"
  | "text"
  | "threshold"
  | "limit";

export interface ComposerInputs {
  kind: string;
  text: string;
  effect: EditableAction;
  threshold01: number;
  limit: number;
}

export const DEFAULT_COMPOSER_INPUTS: ComposerInputs = {
  kind: "",
  text: "",
  effect: "highlight",
  threshold01: 0.35,
  limit: 500,
};

/** Shape of a slot-based mode whose UI is a piecewise entity-slot builder
 *  (`slotComposerKit`) rather than a flat `fields` form. */
export type SlotSpec =
  | { kind: "path"; endpoints: number }
  | { kind: "neighbor" };

/** Context handed to `renderSlots` so it can mount the existing slot shell. */
export interface SlotRenderContext {
  sourceId: string;
  onExit: () => void;
  onClose?: () => void;
}

export interface ComposerDescriptor {
  id: string;
  label: string;
  group: "Traversal" | "Structural";
  hint: string;
  fields: ComposerFieldKind[];
  /** Whether the current inputs form a committable command. */
  isReady: (inputs: ComposerInputs) => boolean;
  /** Pure mapping from inputs to the command the dispatcher/runner executes. */
  build: (inputs: ComposerInputs) => QueryCommand;
  /** One-line live preview shown before commit. */
  preview: (inputs: ComposerInputs) => string;
  /** Present when the mode is slot-based; the palette renders `renderSlots` instead of `fields`. */
  slots?: SlotSpec;
  /** Mounts the existing `slotComposerKit` shell for a slot-based mode. Paired with `slots`. */
  renderSlots?: (ctx: SlotRenderContext) => ReactNode;
}

const trimmed = (text: string) => text.trim();

export const COMPOSER_REGISTRY: ComposerDescriptor[] = [
  {
    id: "effect-all",
    label: "Effect · all nodes",
    group: "Traversal",
    hint: "Color, hide, or resize nodes",
    fields: ["effect"],
    isReady: () => true,
    build: (i) => ({
      family: "traversal",
      kind: "applyEffect",
      source: all(),
      effectors: [],
      action: i.effect,
    }),
    preview: (i) => `${EFFECT_LABEL[i.effect]} all nodes`,
  },
  {
    id: "effect-by-kind",
    label: "Effect · by kind",
    group: "Traversal",
    hint: "Color, hide, or resize one kind of node",
    fields: ["kind", "effect"],
    isReady: (i) => trimmed(i.kind).length > 0,
    build: (i) => ({
      family: "traversal",
      kind: "applyEffect",
      source: byKind(trimmed(i.kind)),
      effectors: [],
      action: i.effect,
    }),
    preview: (i) => `${EFFECT_LABEL[i.effect]} kind: ${trimmed(i.kind) || "…"}`,
  },
];

export const getComposerDescriptor = (
  id: string
): ComposerDescriptor | undefined =>
  COMPOSER_REGISTRY.find((d) => d.id === id);
