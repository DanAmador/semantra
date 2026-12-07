// Re-export from canonical shared location. Scene-internal callers use this shim;
// interaction and other features import directly from @/shared/lib/sinks.
export {
  SEMANTIC_SINK_VENN_LAYER,
  resolveSemanticSinkColor,
  resolveSinkLabel,
  resolveSinkSummary,
} from "@/shared/lib/sinks";
