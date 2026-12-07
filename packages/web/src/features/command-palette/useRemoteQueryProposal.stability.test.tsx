// @vitest-environment jsdom
// PG10 root-cause guard. `useRemoteQueryProposal`'s effect re-runs whenever its caller-owned
// `context` / `propertyPhrases` deps change identity, and every branch of the effect writes
// state. While those writes allocated a fresh object, each write was a *state change*, so a
// caller whose deps are not referentially stable drove effect -> setState -> render -> effect
// forever — the spin that hung the whole vitest worker (this is why mounting
// `<CommandPalette>` was untestable).
//
// There are two independent halves to that defect and this file pins both:
//   * the NON-CANDIDATE branch (`"berlin"`), which reset to a fresh `{ status: "idle" }`
//     synchronously on every effect run — a same-tick spin that freezes the tab;
//   * the CANDIDATE branch (`"find berlin"`), which oscillates `ready <-> resolving` across the
//     200 ms debounce — one fresh `{ status: "ready" }` and two `parseRemoteQuery` calls per
//     cycle, i.e. an unbounded request loop and a flickering suggestion list.
//
// Both probes below are deliberately the pathological caller: they mint a brand-new `context`
// (and `propertyPhrases`) on every render. They record each render and THROW at a small bound,
// so a regression fails fast and loudly here instead of silently wedging the runner.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  isRemoteQueryCandidate,
  useRemoteQueryProposal,
  type RemoteProposalState,
} from "./useRemoteQueryProposal";

import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
import type { QueryProposal } from "@/entities/query/model/remoteQuery";

const { parseRemoteQueryMock } = vi.hoisted(() => ({ parseRemoteQueryMock: vi.fn() }));
vi.mock("@/entities/query/command/text/parseRemoteQuery", () => ({
  parseRemoteQuery: parseRemoteQueryMock,
}));

/** A settled mount is a couple of passes (observed: 3); reaching this bound is a loop. */
const RENDER_BOUND = 20;
/**
 * Settling costs one parse to produce the answer plus one revalidation parse that must bail out
 * (observed: 2). Anything past this is a request loop, no matter how long the window runs.
 */
const PARSE_BOUND = 6;
/**
 * The debounce is stepped one cycle at a time rather than advanced in one jump: each `act`
 * exit is what flushes React's render + effects, and it is the *effect* that arms the next
 * debounce. A single big `advanceTimersByTimeAsync` would therefore fire exactly one timer and
 * pass no matter how badly the hook loops.
 */
const DEBOUNCE_STEP_MS = 250;
const SETTLE_CYCLES = 25;

/**
 * A stable identity for the third arg in the context-change pin below, so the only caller-owned
 * dep that changes across its `rerender` is `context` itself — otherwise a fresh `[]` per render
 * would churn the effect for the wrong reason and blur what the test is pinning.
 */
const STABLE_PROPERTY_PHRASES: readonly string[] = [];

/**
 * Fresh object every call — exactly what the real parser does. A re-parse landing on the same
 * answer must not be mistaken for "the answer changed". `sourceId`/`sourceName` are parameterized
 * so the context-change pin below can hand back a *structurally different* proposal on its
 * second call, the way a real re-parse against a newly attached source would.
 */
const makeProposal = (sourceId = "source-1", sourceName = "Wikidata"): QueryProposal => ({
  canonicalText: "find Berlin (Q64)",
  plan: {
    kind: "remote",
    connectorId: "wikidata",
    sourceId,
    sourceName,
    operation: {
      kind: "lookup",
      entity: { id: "Q64", label: "Berlin" },
      depth: 0,
      direction: "both",
      limit: 80,
    },
  },
  explanation: "Look up Berlin",
  unresolved: [],
  warnings: [],
});

const Probe = ({ text, statuses }: { text: string; statuses: string[] }) => {
  // Fresh identities every render — exactly what an un-memoized caller hands the hook.
  const context: QueryTextContext = {
    knownKinds: [],
    entities: [],
    selectedNodeIds: [],
    selectedEdgeKeys: [],
  };
  const state = useRemoteQueryProposal(text, context, []);
  // The render log doubles as the render counter — a plain counter variable would be an
  // outer-scope reassignment during render, which the react-hooks lint (rightly) rejects.
  statuses.push(state.status);
  if (statuses.length >= RENDER_BOUND) {
    throw new Error(
      `useRemoteQueryProposal did not settle: ${statuses.length} renders for an un-memoized context (infinite effect->setState loop).`
    );
  }
  return null;
};

describe("useRemoteQueryProposal render stability", () => {
  beforeEach(() => {
    parseRemoteQueryMock.mockReset();
    parseRemoteQueryMock.mockImplementation(() => Promise.resolve(makeProposal()));
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("settles on the non-candidate branch for a caller that rebuilds its context every render", () => {
    // Coverage boundary: `"berlin"` is deliberately NOT remote grammar, so this case exercises
    // the synchronous `setState(IDLE)` reset only — it never reaches the debounce/parse path
    // that the candidate case below covers.
    expect(isRemoteQueryCandidate("berlin", [])).toBe(false);
    const statuses: string[] = [];

    render(<Probe text="berlin" statuses={statuses} />);

    expect(statuses.length).toBeLessThan(RENDER_BOUND);
    expect(statuses.at(-1)).toBe("idle");
    expect(parseRemoteQueryMock).not.toHaveBeenCalled();
  });

  it("settles on the candidate branch, without re-parsing forever, for the same caller", async () => {
    // Coverage boundary: `"find berlin"` IS remote grammar, so this drives the
    // debounce -> resolving -> parse -> ready path — the half the non-candidate case cannot see.
    expect(isRemoteQueryCandidate("find berlin", [])).toBe(true);
    const statuses: string[] = [];

    render(<Probe text="find berlin" statuses={statuses} />);
    for (let cycle = 0; cycle < SETTLE_CYCLES; cycle += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DEBOUNCE_STEP_MS);
      });
    }

    expect(statuses.length).toBeLessThan(RENDER_BOUND);
    expect(statuses.at(-1)).toBe("ready");
    // The load-bearing assertion: a `ready <-> resolving` oscillation would keep firing the
    // debounce for the whole window, so the parse count — not just the render count — must stop.
    expect(parseRemoteQueryMock.mock.calls.length).toBeLessThanOrEqual(PARSE_BOUND);
  });

  // Not a render-count bound like the two cases above — this one pins a *behavior* the fix is
  // required to keep. The termination contract's dep array still lists `context` /
  // `propertyPhrases` on purpose (see the docblock on `useRemoteQueryProposal`): the two
  // mechanisms above stop the loop by absorbing no-op writes, but nothing upstream of them stops
  // the effect from re-running when `context` changes to a genuinely *different* value, and that
  // is deliberate — a user attaching a data source while text sits in the box must still get a
  // fresh parse. A "simplification" that instead drops `context`/`propertyPhrases` from the dep
  // array closes the loop too (one parse, done) and would pass every other case in this file,
  // while silently losing this. See useRemoteQueryProposal.ts:116 for the guarded array.
  it("re-parses and advances to a new proposal when context changes to a genuinely different value (pins re-parse-on-context-change; NOT a render/parse-count bound)", async () => {
    const proposalForSourceOne = makeProposal("source-1", "Wikidata");
    const proposalForSourceTwo = makeProposal("source-2", "Wikidata Test");
    parseRemoteQueryMock.mockReset();
    parseRemoteQueryMock.mockResolvedValueOnce(proposalForSourceOne).mockResolvedValue(proposalForSourceTwo);

    const contextA: QueryTextContext = {
      knownKinds: [],
      entities: [],
      selectedNodeIds: [],
      selectedEdgeKeys: [],
      dataSources: [{ sourceId: "source-1", sourceName: "Wikidata" }],
      activeSourceId: "source-1",
    };
    // Genuinely different from `contextA`: a distinct `dataSources` entry and `activeSourceId`,
    // not merely a fresh identity for an equivalent value (the two cases above already cover
    // identity churn on a value-equivalent context).
    const contextB: QueryTextContext = {
      knownKinds: [],
      entities: [],
      selectedNodeIds: [],
      selectedEdgeKeys: [],
      dataSources: [{ sourceId: "source-2", sourceName: "Wikidata Test" }],
      activeSourceId: "source-2",
    };

    const states: RemoteProposalState[] = [];
    const StateProbe = ({ context }: { context: QueryTextContext }) => {
      const state = useRemoteQueryProposal("find berlin", context, STABLE_PROPERTY_PHRASES);
      states.push(state);
      return null;
    };

    const { rerender } = render(<StateProbe context={contextA} />);
    for (let cycle = 0; cycle < SETTLE_CYCLES; cycle += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DEBOUNCE_STEP_MS);
      });
    }
    expect(states.at(-1)).toEqual({ status: "ready", proposal: proposalForSourceOne });

    rerender(<StateProbe context={contextB} />);
    for (let cycle = 0; cycle < SETTLE_CYCLES; cycle += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DEBOUNCE_STEP_MS);
      });
    }

    expect(states.at(-1)).toEqual({ status: "ready", proposal: proposalForSourceTwo });
    expect(parseRemoteQueryMock.mock.calls.length).toBe(2);
  });
});
