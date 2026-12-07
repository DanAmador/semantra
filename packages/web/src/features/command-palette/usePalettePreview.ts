import { useEffect, useRef } from "react";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import { actsUnpicked, type CommandCandidate } from "@/entities/query/command/text";
import { evaluatePipelineCached } from "@/features/scene/derivation/pipelineResolvers";

/**
 * #80: the highlighted palette row previews its effect on nodes already in the scene, so a
 * query no longer feels inert until it runs.
 *
 * The preview is the existing transient `system:preview` query. This hook only writes that
 * query's input, `ontologyPreviewStore` (the same one the Queries panel's row hover writes),
 * and derivation paints it; nothing here touches a brain attribute. Only lens rows preview: a
 * traversal `applyEffect` over a pipeline (highlight, dim, hide, label, `@handle` refs), whose
 * node set can be read off the scene without running anything. Rows that fetch (remote plans)
 * or score (sinks) have nothing on screen to show yet.
 */

/** How long the highlighted row must settle before its set is resolved (keeps typing off the evaluation path). */
const PREVIEW_SETTLE_MS = 120;

/** The node and edge keys a lens row would touch, or null when the row is not a previewable lens. */
export const previewTargetsFor = (
  candidate: CommandCandidate,
  brain: GraphologyBrain
): { nodeIds: string[]; edgeKeys: string[] } | null => {
  if (candidate.disabled) return null;
  for (const command of candidate.commands) {
    if (command.family !== "traversal" || command.kind !== "applyEffect") continue;
    const producer = command.producer;
    if (producer && producer.kind !== "pipeline") return null;
    const source = producer?.source ?? command.source;
    if (!source) return null;
    const effectors = producer?.effectors ?? command.effectors ?? [];
    const resolved = evaluatePipelineCached(brain, source, effectors);
    return { nodeIds: [...resolved.nodes], edgeKeys: [...resolved.edges] };
  }
  return null;
};

/**
 * Previews `candidate` while `active` (the palette input has focus), and clears the preview it
 * set on blur, when the row stops being previewable, and on unmount (the palette closing).
 * It only ever clears a preview it set itself, so it never wipes the Queries panel's.
 *
 * N1 (round 3): a row the parser only guessed at (`actsUnpicked` false) previews only once the
 * user `picked` it. Typing "Dim Sum" must not light Samuel Beckett.
 */
export const usePalettePreview = (
  candidate: CommandCandidate | undefined,
  active: boolean,
  picked = false
): void => {
  const ownsPreview = useRef(false);
  const previewable = candidate && (picked || actsUnpicked(candidate)) ? candidate : undefined;

  useEffect(() => {
    const clearOwn = () => {
      if (!ownsPreview.current) return;
      ownsPreview.current = false;
      useOntologyPreviewStore.getState().clearPreview();
    };
    if (!active || !previewable) {
      clearOwn();
      return;
    }
    const timer = window.setTimeout(() => {
      let targets: ReturnType<typeof previewTargetsFor> = null;
      try {
        targets = previewTargetsFor(previewable, useGraphStore.getState().brain);
      } catch {
        // A graph mid-reconcile can briefly lack what a resolver reads; no preview then.
        targets = null;
      }
      if (!targets || targets.nodeIds.length === 0) {
        clearOwn();
        return;
      }
      ownsPreview.current = true;
      useOntologyPreviewStore.getState().setPreview(targets.nodeIds, targets.edgeKeys);
    }, PREVIEW_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [previewable, active]);

  useEffect(
    () => () => {
      if (!ownsPreview.current) return;
      ownsPreview.current = false;
      useOntologyPreviewStore.getState().clearPreview();
    },
    []
  );
};
