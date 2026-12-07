export const shouldRebuildEdges = ({
  nodePositionVersion,
  previousNodePositionVersion,
  renderedEdgeTopologyVersion,
  previousRenderedEdgeTopologyVersion,
  removalFadeVersion = 0,
  previousRemovalFadeVersion = 0,
}: {
  nodePositionVersion: number;
  previousNodePositionVersion: number;
  renderedEdgeTopologyVersion: number;
  previousRenderedEdgeTopologyVersion: number;
  /**
   * Bumps when links start fading as removal ghosts, or a ghost ends before its time (#75): the
   * rebuild draws them. A fade running out is no reason to rebuild (`RemovalFades.expiredVersion`).
   */
  removalFadeVersion?: number;
  previousRemovalFadeVersion?: number;
}) =>
  nodePositionVersion !== previousNodePositionVersion ||
  renderedEdgeTopologyVersion !== previousRenderedEdgeTopologyVersion ||
  removalFadeVersion !== previousRemovalFadeVersion;
