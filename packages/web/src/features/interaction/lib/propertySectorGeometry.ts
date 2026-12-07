import { dot } from "@/entities/query/lib/embedding/cosine";

export type PropertySectorInput = Readonly<{
  propertyId: string;
  childCount: number;
  vector?: Float32Array;
}>;

export type PropertySectorGeometry = Readonly<{
  orderByPropertyId: ReadonlyMap<string, number>;
  salienceByPropertyId: ReadonlyMap<string, number>;
}>;

const salienceFor = (parent: Float32Array | undefined, property: Float32Array | undefined) => {
  if (!parent || !property) return 1;
  const similarity = Math.max(-1, Math.min(1, dot(parent, property)));
  return 0.75 + 0.5 * ((similarity + 1) / 2);
};

/**
 * Order property sectors as a deterministic greedy cosine walk. The caller owns
 * I/O; this stays a pure numeric bridge between cached property vectors and fan
 * geometry.
 */
export const planPropertySectorGeometry = (
  parentVector: Float32Array | undefined,
  sectors: readonly PropertySectorInput[],
): PropertySectorGeometry => {
  const sorted = sectors.slice().sort((left, right) => left.propertyId.localeCompare(right.propertyId));
  const withVectors = sorted.filter((sector): sector is PropertySectorInput & { vector: Float32Array } => sector.vector !== undefined);
  const withoutVectors = sorted.filter((sector) => sector.vector === undefined);
  const ordered: PropertySectorInput[] = [];
  const remaining = new Map(withVectors.map((sector) => [sector.propertyId, sector]));
  let current: (PropertySectorInput & { vector: Float32Array }) | undefined = withVectors[0];

  while (current) {
    ordered.push(current);
    remaining.delete(current.propertyId);
    let next: (PropertySectorInput & { vector: Float32Array }) | undefined;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (const candidate of remaining.values()) {
      const score = dot(current.vector, candidate.vector);
      if (!next || score > bestScore || (score === bestScore && candidate.propertyId < next.propertyId)) {
        next = candidate;
        bestScore = score;
      }
    }
    current = next;
  }
  ordered.push(...withoutVectors);

  return {
    orderByPropertyId: new Map(ordered.map((sector, index) => [sector.propertyId, index])),
    salienceByPropertyId: new Map(sorted.map((sector) => [
      sector.propertyId,
      salienceFor(parentVector, sector.vector),
    ])),
  };
};
