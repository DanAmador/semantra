// @vitest-environment jsdom
import { render, screen, cleanup, fireEvent, act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fitCameraToGraph = vi.fn();
let graphOrder = 0;
let cameraMode: "manual" | "nudge" = "manual";

vi.mock("@/features/scene/camera/fitCameraToGraph", () => ({
  fitCameraToGraph: () => fitCameraToGraph(),
}));
vi.mock("@/entities/brain/store", () => ({
  useGraphStore: { getState: () => ({ brain: { graph: { order: graphOrder } } }) },
}));
vi.mock("@/shared/store/cameraControlsStore", () => ({
  useCameraControlsStore: (selector: (s: unknown) => unknown) =>
    selector({ cameraMode }),
}));

import { RunFeedbackChip, describeRunFeedback, useRunFeedback } from "./RunFeedbackChip";

import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import type { ConnectorId } from "@/entities/query/model/connector";
import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";



afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  graphOrder = 0;
  cameraMode = "manual";
});

describe("describeRunFeedback (EL7 feedback classification)", () => {
  it("announces additions when the scene grew", () => {
    expect(describeRunFeedback({ prevNodeCount: 10, nextNodeCount: 89 })).toEqual({
      text: "Added 79 nodes",
      variant: "added",
    });
  });

  it("singularizes a single added node", () => {
    expect(describeRunFeedback({ prevNodeCount: 0, nextNodeCount: 1 })?.text).toBe(
      "Added 1 node"
    );
  });

  it("announces a highlight count when known and the scene did not grow", () => {
    expect(
      describeRunFeedback({ prevNodeCount: 80, nextNodeCount: 80, highlightedCount: 6 })
    ).toEqual({ text: "Highlighted 6 nodes", variant: "highlighted" });
  });

  it("returns null for an empty / no-op burst", () => {
    expect(describeRunFeedback({ prevNodeCount: 80, nextNodeCount: 80 })).toBeNull();
  });

  // #60: a lookup says WHAT it added, in the words the user searched with.
  it("names a lookup's entity and its neighbors instead of a bare node count", () => {
    expect(
      describeRunFeedback({
        prevNodeCount: 0,
        nextNodeCount: 24,
        lookup: { subject: { label: "Ada Lovelace", depth: 1 }, resultSize: 24 },
      })
    ).toEqual({ text: "Added Ada Lovelace and 23 neighbors", variant: "added" });
  });

  it("still says nothing when a lookup added nothing", () => {
    expect(
      describeRunFeedback({
        prevNodeCount: 24,
        nextNodeCount: 24,
        lookup: { subject: { label: "Ada Lovelace", depth: 1 }, resultSize: 24 },
      })
    ).toBeNull();
  });
});

describe("RunFeedbackChip (presentational)", () => {
  it("renders the feedback text and a Fit view action in manual mode after adds", () => {
    cameraMode = "manual";
    render(<RunFeedbackChip feedback={{ text: "Added 4 nodes", variant: "added" }} />);
    expect(screen.getByText("Added 4 nodes")).toBeTruthy();
    fireEvent.click(screen.getByText("Fit view"));
    expect(fitCameraToGraph).toHaveBeenCalledTimes(1);
  });

  it("hides Fit view in nudge mode (EL1 already framed)", () => {
    cameraMode = "nudge";
    render(<RunFeedbackChip feedback={{ text: "Added 4 nodes", variant: "added" }} />);
    expect(screen.queryByText("Fit view")).toBeNull();
  });

  it("renders Undo only when a handler is provided", () => {
    const onUndo = vi.fn();
    render(
      <RunFeedbackChip
        feedback={{ text: "Highlighted 6 nodes", variant: "highlighted" }}
        onUndo={onUndo}
      />
    );
    fireEvent.click(screen.getByText("Undo"));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it("fits a narrow Scene: the chip shrinks, and the message truncates with its full text as the title", () => {
    render(<RunFeedbackChip feedback={{ text: "Added 4 nodes", variant: "added" }} />);
    expect(screen.getByRole("status").className).toContain("max-w-full");
    const message = screen.getByText("Added 4 nodes");
    expect(message.className).toContain("truncate");
    expect(message.getAttribute("title")).toBe("Added 4 nodes");
  });

  it("renders nothing when there is no feedback", () => {
    const { container } = render(<RunFeedbackChip feedback={null} />);
    expect(container.firstChild).toBeNull();
  });
});

describe("useRunFeedback (registry seam)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    queryResultRegistry.clear();
  });

  // The plugin's line names one note and its links, and a swap brings them at every note opened.
  it("says nothing of picked vault items", () => {
    const query = {
      id: "vault-drop:v", handle: "vault", label: "From Obsidian: Lisbon", enabled: true,
      producer: { kind: "remote", plan: { kind: "remote", connectorId: "imported", sourceId: "v", sourceName: "Vault", operation: { kind: "load", limit: 100, within: { roots: ["a.md"], hops: 1 } } } },
    } as unknown as NamedQuery;
    useNamedQueryStore.setState({ queries: [query] });
    const { result } = renderHook(() => useRunFeedback());
    graphOrder = 5;
    act(() => {
      queryResultRegistry.register({
        kind: "pipeline", resultId: resultIdForNamedQuery(query), nodeIds: new Set(["a", "b"]), provenance: { producerKind: "remote" },
      });
      vi.advanceTimersByTime(200);
    });
    expect(result.current.feedback).toBeNull();
    useNamedQueryStore.setState({ queries: [] });
  });

  it("emits an 'Added N' burst once when a producer result grows the scene", () => {
    graphOrder = 0;
    const { result } = renderHook(() => useRunFeedback());
    expect(result.current.feedback).toBeNull();

    // A producer result lands and the scene grows by 5.
    graphOrder = 5;
    act(() => {
      queryResultRegistry.register({
        kind: "pipeline",
        resultId: "r1",
        nodeIds: new Set(["a", "b", "c", "d", "e"]),
      });
      vi.advanceTimersByTime(200);
    });

    expect(result.current.feedback).toEqual({ text: "Added 5 nodes", variant: "added" });
  });

  // #60: the chip reads the lookup that produced the burst, so one Enter on "Ada Lovelace"
  // reads back as what the user asked for.
  it("names the entity when the burst came from a user lookup", () => {
    const lookup: NamedQuery = {
      id: "remote:wd-1:ada",
      handle: "remoteada",
      origin: "user",
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId: "wikidata" as ConnectorId,
          sourceId: "wd-1",
          sourceName: "Wikidata",
          operation: {
            kind: "lookup",
            entity: { id: "Q7259", label: "Ada Lovelace" },
            depth: 1,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          },
        },
      },
    };
    useNamedQueryStore.setState({ queries: [lookup] });
    try {
      graphOrder = 0;
      const { result } = renderHook(() => useRunFeedback());

      graphOrder = 24;
      const nodeIds = new Set(Array.from({ length: 24 }, (_, index) => `n${index}`));
      act(() => {
        queryResultRegistry.register({
          kind: "pipeline",
          resultId: resultIdForNamedQuery(lookup),
          nodeIds,
          provenance: { producerKind: "remote" },
        });
        // An unrelated registration later in the same burst must not erase the subject.
        queryResultRegistry.register({
          kind: "pipeline",
          resultId: "named:selection",
          nodeIds: new Set(["n0"]),
          provenance: { producerKind: "pipeline" },
        });
        // A remote run registers twice (its result, then its materialization record).
        queryResultRegistry.register({
          kind: "materialization",
          resultId: resultIdForNamedQuery(lookup),
          sourceId: "wd-1",
          materializationId: lookup.id,
          nodeIds,
          provenance: { producerKind: "remote", sourceId: "wd-1" },
        });
        vi.advanceTimersByTime(200);
      });

      expect(result.current.feedback).toEqual({
        text: "Added Ada Lovelace and 23 neighbors",
        variant: "added",
      });

      // `remove()` re-notifies with the lookup's own record still sitting in
      // `lastRegistered`. Growth announced in that window (here: nodes landing without a
      // fresh registration of the lookup) must not be re-attributed to Ada.
      act(() => {
        graphOrder = 27;
        queryResultRegistry.remove(resultIdForNamedQuery(lookup));
        vi.advanceTimersByTime(200);
      });
      expect(result.current.feedback).toEqual({ text: "Added 3 nodes", variant: "added" });
    } finally {
      useNamedQueryStore.setState({ queries: [] });
    }
  });

  // #60 review I4: a restore or a multi-command run lands several fetches in one window.
  // Naming only one of them misreports the burst; the plain count is the honest line.
  it("falls back to the count when a second fetch lands in the same window", () => {
    const lookup: NamedQuery = {
      id: "remote:wd-1:ada",
      handle: "remoteada",
      origin: "user",
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId: "wikidata" as ConnectorId,
          sourceId: "wd-1",
          sourceName: "Wikidata",
          operation: {
            kind: "lookup",
            entity: { id: "Q7259", label: "Ada Lovelace" },
            depth: 1,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          },
        },
      },
    };
    useNamedQueryStore.setState({ queries: [lookup] });
    try {
      graphOrder = 0;
      const { result } = renderHook(() => useRunFeedback());

      // Less growth than the lookup alone returned, so only the second-fetch rule can
      // keep the chip from saying "around Ada Lovelace".
      graphOrder = 20;
      act(() => {
        queryResultRegistry.register({
          kind: "pipeline",
          resultId: resultIdForNamedQuery(lookup),
          nodeIds: new Set(Array.from({ length: 24 }, (_, index) => `n${index}`)),
          provenance: { producerKind: "remote" },
        });
        // A different fetch (say, a path) registers in the same window.
        queryResultRegistry.register({
          kind: "pipeline",
          resultId: "named:remote:remote:wd-1:path",
          nodeIds: new Set(["p0", "p1", "p2", "p3", "p4", "p5"]),
          provenance: { producerKind: "remote" },
        });
        vi.advanceTimersByTime(200);
      });

      expect(result.current.feedback).toEqual({ text: "Added 20 nodes", variant: "added" });

      // Order-independent: the other fetch registering FIRST mixes the burst just the same.
      graphOrder = 40;
      act(() => {
        queryResultRegistry.register({
          kind: "pipeline",
          resultId: "named:remote:remote:wd-1:path2",
          nodeIds: new Set(["q0"]),
          provenance: { producerKind: "remote" },
        });
        queryResultRegistry.register({
          kind: "pipeline",
          resultId: resultIdForNamedQuery(lookup),
          nodeIds: new Set(Array.from({ length: 24 }, (_, index) => `n${index}`)),
          provenance: { producerKind: "remote" },
        });
        vi.advanceTimersByTime(200);
      });
      expect(result.current.feedback).toEqual({ text: "Added 20 nodes", variant: "added" });
    } finally {
      useNamedQueryStore.setState({ queries: [] });
    }
  });
});
