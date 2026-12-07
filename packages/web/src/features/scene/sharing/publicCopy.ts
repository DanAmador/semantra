/**
 * What a public share link keeps of a Dataset file (ticket 004, plugin spec §13): a vault bundle
 * without its note vectors, which can partly give away the notes' text. Everything else as it is.
 * The bundle given is never changed: the private Save keeps its vectors. Applied where every
 * shared copy is written (`storeDatasetCopies` into the public bucket).
 */
export const forPublicCopy = (json: unknown): unknown => {
  if (typeof json !== "object" || json === null) return json;
  const bundle = json as { vault?: { format?: unknown }; embedding?: unknown };
  if (bundle.vault?.format !== "vault" || !("embedding" in bundle)) return json;
  const { embedding: _vectors, ...rest } = bundle;
  return rest;
};
