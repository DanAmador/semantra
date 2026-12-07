# Graph Runtime Capability Providers

This directory splits the monolithic, service-locator styled `GraphContext` into four scoped runtime capability providers. This aligns runtime state boundaries and prevents high-risk coupling between different features (e.g. simulation vs rendering vs visual attributes).

## Runtimes

### 1. `GraphProjectionRuntime`
- **Focus**: The topological state of the graph - which nodes and edges are projection-active.
- **Attributes**: `projectionRef`, `nodeLookupRef`, `renderedEdgeTopologyVersionRef`, `simulationTopologyVersionRef`, `removalFades` (what the projection's removal passes left fading as ghosts, #75).
- **Consumers**: Any hook checking node existence, neighbors, or topological updates (e.g., path overlays, auto-framing on load).

### 2. `GraphRenderRuntime`
- **Focus**: GPU meshes, instancing pools, render positions, and performance-sensitive spatial statistics.
- **Attributes**: `meshRef`, `nodeGpuPoolRef`, `nodeApiRef`, `edgeApiRef`, `latestSimulationPositionsRef`, `nodeStatsRef`, etc.
- **Consumers**: Subsystems that directly write to WebGL buffers, trigger matrix uploads, or manage geometric properties.

### 3. `GraphFrameRuntime`
- **Focus**: R3F render frame loop callback subscription.
- **Attributes**: `registerFrameCallback`, `frameCallbacksRef`.
- **Consumers**: Hooks that need to run custom animation ticks or recalculate stats on every Three.js render frame.

### 4. `GraphVisualRuntime`
- **Focus**: Styling properties and visual state accumulation.
- **Attributes**: `nodeObjectsRef`, `nodeScalesRef`, `accumulatorRef`.
- **Consumers**: State machines and interaction coordinators that manage hovers, highlights, selections, and transition lerps.
