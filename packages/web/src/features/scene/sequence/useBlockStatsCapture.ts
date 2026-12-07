import { useGraphEvents } from "@/entities/brain/store/useGraphEvents";
import { scheduleBlockStatsCapture } from "@/features/scene/sequence/blockStatsCapture";

/**
 * Mounted once in the scene. Every structural change re-arms the settle capture,
 * so a block's counts land as soon as its queries stop moving the graph.
 *
 * `useGraphEvents` only subscribes to events with a provided handler, so this
 * costs one `structuralChange` subscription and nothing else.
 */
export const useBlockStatsCapture = (): void => {
  useGraphEvents({ structuralChange: () => scheduleBlockStatsCapture() });
};
