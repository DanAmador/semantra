import { cosine } from "./score";

export interface NoteCluster {
  centralNoteId: string;
  memberIds: string[];
  /** The unit center the notes were assigned to: a note belongs to the group whose center it is most similar to. */
  center: Float32Array;
}

// Bound the refinement work for large vaults. Final assignment still reads every note.
const MAX_FIT_NOTES = 1_024;
const MAX_PASSES = 4;
const SEED = 42;

const nextSeed = (seed: number): number => (Math.imul(seed, 1664525) + 1013904223) >>> 0;

/** Indices of the notes the centers are fitted on: every note, or a seeded sample. */
function sampleForFit(noteCount: number, count: number): number[] {
  const size = Math.max(count, MAX_FIT_NOTES);
  const sample = Array.from({ length: noteCount }, (_, index) => index);
  if (noteCount <= size) return sample;

  let seed = SEED;
  // Partial Fisher-Yates: draw distinct notes without changing the order used for output.
  for (let index = 0; index < size; index += 1) {
    seed = nextSeed(seed);
    const chosen = index + Math.floor((seed / 2 ** 32) * (sample.length - index));
    [sample[index], sample[chosen]] = [sample[chosen]!, sample[index]!];
  }
  return sample.slice(0, size);
}

/** k-means++ seeding with cosine distance on unit vectors. */
function seedCenters(vectors: readonly Float32Array[], count: number, membership: Int32Array): Float32Array[] {
  const weights = new Float64Array(vectors.length).fill(1);
  const centers: Float32Array[] = [];
  let seed = SEED;
  for (let group = 0; group < count; group += 1) {
    seed = nextSeed(seed);
    let total = 0;
    for (const weight of weights) total += weight;
    let remaining = (seed / 2 ** 32) * total;

    // When every remaining distance is zero, use the first unchosen note.
    let chosen = membership.indexOf(-1);
    for (let note = 0; note < weights.length; note += 1) {
      remaining -= weights[note]!;
      if (remaining < 0) {
        chosen = note;
        break;
      }
    }

    const center = vectors[chosen]!;
    centers.push(center);
    membership[chosen] = group;
    weights[chosen] = 0;
    if (centers.length === count) break;
    for (let note = 0; note < vectors.length; note += 1) {
      if (membership[note] !== -1) continue;
      const distance = Math.max(0, 1 - cosine(vectors[note]!, center));
      weights[note] = group === 0 ? distance : Math.min(weights[note]!, distance);
    }
  }
  return centers;
}

/** Give each empty group the worst-fitting note from a group that can spare one. */
function fillEmptyGroups(membership: Int32Array, sizes: Uint32Array, fits: Float64Array): boolean {
  let moved = false;
  for (let group = 0; group < sizes.length; group += 1) {
    if (sizes[group] !== 0) continue;
    let donor = -1;
    let worstFit = Infinity;
    for (let note = 0; note < membership.length; note += 1) {
      if (sizes[membership[note]!]! > 1 && fits[note]! < worstFit) {
        donor = note;
        worstFit = fits[note]!;
      }
    }
    sizes[membership[donor]!]! -= 1;
    membership[donor] = group;
    sizes[group] = 1;
    moved = true;
  }
  return moved;
}

function assignNotes(
  vectors: readonly Float32Array[],
  centers: readonly Float32Array[],
  membership: Int32Array,
  sizes: Uint32Array,
  fits: Float64Array,
): boolean {
  let changed = false;
  sizes.fill(0);
  for (let note = 0; note < vectors.length; note += 1) {
    const vector = vectors[note]!;
    const previous = membership[note]!;
    // Keep the previous group on ties so coincident centers can retain their members.
    let nearest = 0;
    let bestFit = -Infinity;
    for (let group = 0; group < centers.length; group += 1) {
      const fit = cosine(vector, centers[group]!);
      if (fit > bestFit || (fit === bestFit && group === previous)) {
        nearest = group;
        bestFit = fit;
      }
    }
    changed ||= nearest !== previous;
    membership[note] = nearest;
    sizes[nearest]! += 1;
    fits[note] = bestFit;
  }
  return fillEmptyGroups(membership, sizes, fits) || changed;
}

function sumMembers(vectors: readonly Float32Array[], membership: Int32Array, sums: Float64Array[]): void {
  for (const sum of sums) sum.fill(0);
  for (let note = 0; note < vectors.length; note += 1) {
    const vector = vectors[note]!;
    const sum = sums[membership[note]!]!;
    for (let dim = 0; dim < sum.length; dim += 1) sum[dim]! += vector[dim]!;
  }
}

export interface ClusterFit {
  /** Unit centers, one per group. */
  centers: Float32Array[];
  /** Index into the sorted notes of each note the centers were fitted on. */
  sampleIndices: number[];
  /** Group of each sampled note after fitting, parallel to `sampleIndices`. */
  fittedMembership: Int32Array;
}

/**
 * Fit `count` centers on `vectors` (already in sorted-id order), using a seeded sample for
 * large vaults. Exported for tests; callers use `clusterNotes`.
 */
export function fitClusters(vectors: readonly Float32Array[], count: number): ClusterFit {
  const sampleIndices = sampleForFit(vectors.length, count);
  const fittingVectors = sampleIndices.map((index) => vectors[index]!);
  const fittedMembership = new Int32Array(fittingVectors.length).fill(-1);
  const fittedScores = new Float64Array(fittingVectors.length);
  const sizes = new Uint32Array(count);
  const centers = seedCenters(fittingVectors, count, fittedMembership).map((vector) => vector.slice());
  const sums = centers.map((center) => new Float64Array(center.length));

  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    if (!assignNotes(fittingVectors, centers, fittedMembership, sizes, fittedScores)) break;
    sumMembers(fittingVectors, fittedMembership, sums);
    for (let group = 0; group < count; group += 1) {
      const sum = sums[group]!;
      const center = centers[group]!;
      let squaredNorm = 0;
      for (const value of sum) squaredNorm += value * value;
      const norm = Math.sqrt(squaredNorm) || 1;
      for (let dim = 0; dim < sum.length; dim += 1) center[dim] = sum[dim]! / norm;
    }
  }
  return { centers, sampleIndices, fittedMembership };
}

/**
 * Partition normalized note vectors of the same dimension by cosine similarity.
 * Groups and members are deterministic for the same ids and vectors, regardless of map
 * order. Each group names the member nearest its arithmetic mean, with id breaking ties.
 */
export function clusterNotes(vectorsById: ReadonlyMap<string, Float32Array>, count: number): NoteCluster[] {
  if (!Number.isSafeInteger(count) || count < 0) throw new RangeError("Group count must be a nonnegative integer");
  if (count === 0) return [];

  const ids = [...vectorsById.keys()].sort();
  if (ids.length <= count) return ids.map((id) => ({ centralNoteId: id, memberIds: [id], center: vectorsById.get(id)! }));

  const vectors = ids.map((id) => vectorsById.get(id)!);
  const { centers, sampleIndices, fittedMembership } = fitClusters(vectors, count);

  // Assign every note, starting from the fitted groups so a sampled note keeps its group
  // on a cosine tie; notes outside the sample start unassigned.
  const membership = new Int32Array(vectors.length).fill(-1);
  sampleIndices.forEach((note, sampled) => {
    membership[note] = fittedMembership[sampled]!;
  });
  const sizes = new Uint32Array(count);
  const sums = centers.map((center) => new Float64Array(center.length));
  assignNotes(vectors, centers, membership, sizes, new Float64Array(vectors.length));
  sumMembers(vectors, membership, sums);

  const groups: NoteCluster[] = centers.map((center) => ({ centralNoteId: "", memberIds: [], center }));
  const bestDistances = new Float64Array(count).fill(Infinity);
  for (let note = 0; note < ids.length; note += 1) {
    const group = membership[note]!;
    const cluster = groups[group]!;
    const id = ids[note]!;
    cluster.memberIds.push(id);

    const sum = sums[group]!;
    const size = sizes[group]!;
    const vector = vectors[note]!;
    let distance = 0;
    for (let dim = 0; dim < sum.length; dim += 1) {
      const delta = vector[dim]! - sum[dim]! / size;
      distance += delta * delta;
    }
    if (distance < bestDistances[group]!) {
      bestDistances[group] = distance;
      cluster.centralNoteId = id;
    }
  }
  return groups;
}
