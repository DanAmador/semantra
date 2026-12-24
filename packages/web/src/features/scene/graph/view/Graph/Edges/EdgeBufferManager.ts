import { resolveEndpointId } from "@/entities/brain/lib/forceGraph";
import type { LinkObject } from "@/shared/types/graphData";

/**
 * Segments along each edge's ribbon. The shader bends the ribbon along a cubic: straight for most
 * links, but a link between two Groups bundles through the Groups' centres (`edgeCurve.ts`), and
 * 12 segments carry that bend smoothly. It was 20, and at 96k edges that was 4M vertices a frame;
 * it was 4 while every link was straight. Every instance shares the ribbon, so a straight link
 * pays for it too: 96k links are 2.5M vertices.
 */
const STRIP_SEGMENTS = 12;
export const VERTICES_PER_EDGE = (STRIP_SEGMENTS + 1) * 2;
export const INDICES_PER_EDGE = STRIP_SEGMENTS * 6;

export const BASE_STRIP_POSITIONS = new Float32Array(VERTICES_PER_EDGE * 3);
export const BASE_STRIP_INDICES = new Uint32Array(INDICES_PER_EDGE);

for (let i = 0; i <= STRIP_SEGMENTS; i++) {
    const t = i / STRIP_SEGMENTS;
    const baseIndex = i * 2;
    const bottomOffset = baseIndex * 3;
    const topOffset = (baseIndex + 1) * 3;

    BASE_STRIP_POSITIONS[bottomOffset] = t;
    BASE_STRIP_POSITIONS[bottomOffset + 1] = -0.5;
    BASE_STRIP_POSITIONS[bottomOffset + 2] = 0;

    BASE_STRIP_POSITIONS[topOffset] = t;
    BASE_STRIP_POSITIONS[topOffset + 1] = 0.5;
    BASE_STRIP_POSITIONS[topOffset + 2] = 0;
}

let indexCursor = 0;
for (let segment = 0; segment < STRIP_SEGMENTS; segment++) {
    const v0 = segment * 2;
    const v1 = v0 + 1;
    const v2 = v0 + 2;
    const v3 = v0 + 3;

    BASE_STRIP_INDICES[indexCursor++] = v0;
    BASE_STRIP_INDICES[indexCursor++] = v2;
    BASE_STRIP_INDICES[indexCursor++] = v1;

    BASE_STRIP_INDICES[indexCursor++] = v1;
    BASE_STRIP_INDICES[indexCursor++] = v2;
    BASE_STRIP_INDICES[indexCursor++] = v3;
}


const resolveEdgeIdentifier = (edge: LinkObject): string => {
    const id = (edge as LinkObject & { id?: string | number }).id;
    if (id !== undefined && id !== null) {
        return String(id);
    }
    return buildEdgeIdentifier(edge.source, edge.target);
};

export const buildEdgeIdentifier = (
    source: LinkObject["source"],
    target: LinkObject["target"],
): string => {
    const sourceId = resolveEndpointId(source) ?? "";
    const targetId = resolveEndpointId(target) ?? "";
    return `${sourceId}-${targetId}`;
};

/** The edge buffer's first size; it doubles from here when a scene needs more. */
export const EDGE_CAPACITY_STEP = 10_000;

/** The smallest size (the first step, doubled as often as needed) that holds `count` edges. */
export const edgeCapacityFor = (count: number): number => {
    let capacity = EDGE_CAPACITY_STEP;
    while (capacity < count) capacity *= 2;
    return capacity;
};

/**
 * The next size once a buffer of `full` edges ran out, for a Scene of `links`. `pending` is the size already asked for:
 * each rebuild before that one is in place finds the same buffer full and asks again, and must get the same answer.
 */
export const grownEdgeCapacity = (pending: number, full: number, links: number): number =>
    Math.max(pending, full * 2, edgeCapacityFor(links));

export class EdgeBufferManager {
    private readonly edgeToIndex = new Map<string, number>();
    private readonly indexToEdgeId = new Map<number, string>();
    private readonly freeIndices: number[] = [];
    private edgeCount = 0;
    private overflowed = false;

    /** `onOverflow` gets this buffer's size, once until the next `clear`, when an edge finds no free slot: the owner can grow. */
    constructor(
        private readonly maxEdges = EDGE_CAPACITY_STEP,
        private readonly onOverflow?: (full: number) => void,
    ) {}

    public allocate(edge: LinkObject): { id: string; index: number; created: boolean } | null {
        const id = resolveEdgeIdentifier(edge);
        const existing = this.edgeToIndex.get(id);
        if (existing !== undefined) {
            return { id, index: existing, created: false };
        }

        let index = this.freeIndices.pop();
        if (index === undefined) {
            if (this.edgeCount >= this.maxEdges) {
                if (!this.overflowed) {
                    this.overflowed = true;
                    this.onOverflow?.(this.maxEdges);
                }
                return null;
            }
            index = this.edgeCount++;
        }

        this.edgeToIndex.set(id, index);
        this.indexToEdgeId.set(index, id);
        return { id, index, created: true };
    }

    public release(edgeId: string): number | null {
        const index = this.edgeToIndex.get(edgeId);
        if (index === undefined) {
            return null;
        }
        this.edgeToIndex.delete(edgeId);
        this.indexToEdgeId.delete(index);
        this.freeIndices.push(index);
        return index;
    }

    public getIndex(edge: LinkObject | string): number | undefined {
        if (typeof edge === "string") {
            return this.edgeToIndex.get(edge);
        }
        const id = resolveEdgeIdentifier(edge);
        return this.edgeToIndex.get(id);
    }

    public getEdgeIdByIndex(index: number): string | undefined {
        return this.indexToEdgeId.get(index);
    }

    public clear(): void {
        this.edgeToIndex.clear();
        this.indexToEdgeId.clear();
        this.freeIndices.length = 0;
        this.edgeCount = 0;
        this.overflowed = false;
    }

    public getActiveEdgeCount(): number {
        return this.edgeToIndex.size;
    }

    /** One past the highest slot handed out since the last clear: every edge in use is below it. */
    public getHighWaterMark(): number {
        return this.edgeCount;
    }

    public getMaxEdges(): number {
        return this.maxEdges;
    }
}
