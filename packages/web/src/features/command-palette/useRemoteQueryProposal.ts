import { useEffect, useRef, useState } from "react";

import {
  hasPropertyPhrase,
  hasRemoteVerbPrefix,
  isBareEntityRef,
} from "@/entities/query/command/text/entityRef";
import { isPathText } from "@/entities/query/command/text/parsePath";
import { parseRemoteQuery } from "@/entities/query/command/text/parseRemoteQuery";
import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
import type { QueryProposal } from "@/entities/query/model/remoteQuery";
import { errorMessage } from "@/shared/lib/errors";

export type RemoteProposalState =
  | { status: "idle" }
  | { status: "resolving" }
  | { status: "ready"; proposal: QueryProposal }
  | { status: "error"; message: string };

/** Payload-free idle state; a frozen module singleton so a repeat write is a true no-op under React's `Object.is` bail-out. See the termination-contract docblock on {@link useRemoteQueryProposal}. */
const IDLE: RemoteProposalState = Object.freeze({ status: "idle" });
/** Payload-free resolving state; same singleton reasoning as {@link IDLE}. */
const RESOLVING: RemoteProposalState = Object.freeze({ status: "resolving" });

/**
 * Structural equality for a settled proposal. `QueryProposal` is a plain JSON tree (strings,
 * numbers, arrays, object literals — no `Map`/`Set`/class instances) built by exactly one
 * construction site (`proposalForPlan`), so key order is fixed and a stringify compare is an
 * exact structural compare here rather than an approximation.
 */
const sameProposal = (a: QueryProposal, b: QueryProposal): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

const nextReady = (prev: RemoteProposalState, proposal: QueryProposal): RemoteProposalState =>
  prev.status === "ready" && sameProposal(prev.proposal, proposal) ? prev : { status: "ready", proposal };

const nextError = (prev: RemoteProposalState, message: string): RemoteProposalState =>
  prev.status === "error" && prev.message === message ? prev : { status: "error", message };

/** Whether typed text is worth handing to the async `parseRemoteQuery`: a leading `find`/`fetch`/`path` verb (`path` goes to a source only when the Scene has no route, #262), a bare resolved entity ref, or a known property phrase (the triple pivot). Cheap pre-filter that keeps the parser off ordinary entity-search keystrokes. The three text predicates it composes live next to `splitEntityRef` in `entities/query/command/text/entityRef.ts`, so a pure caller (the palette's candidate builder) can reach them without importing a hook module. */
export const isRemoteQueryCandidate = (text: string, propertyPhrases?: readonly string[]): boolean => {
  // `path A to B` too (#262): `parseRemoteQuery` answers it only when the Scene has no route.
  if (hasRemoteVerbPrefix(text) || isPathText(text)) return true;
  if (isBareEntityRef(text, propertyPhrases)) return true;
  return hasPropertyPhrase(text, propertyPhrases);
};

/**
 * The termination contract for this hook, in one place.
 *
 * The effect below re-runs whenever its caller-owned deps (`context`, `propertyPhrases`) change
 * identity, and the hook cannot control those identities. So every state write it makes must be
 * a genuine *value* change, or it closes a cycle: write -> render -> caller mints a new
 * `context` -> effect re-runs -> write. An un-memoized `QueryTextContext` used to spin the
 * renderer forever this way (it hung the whole vitest worker, which is why mounting
 * `<CommandPalette>` was untestable).
 *
 * Three mechanisms together make every no-op write invisible to React's `Object.is` bail-out:
 *   1. the payload-free states are frozen module singletons, not fresh literals;
 *   2. settled results (`ready`/`error`) are written through a functional update that returns
 *      the previous state when the re-parse landed on the same answer ({@link sameProposal});
 *   3. `resolving` is not re-announced over a result already settled for the same text
 *      (see `settledForText`), since `ready -> resolving` is always a value change.
 *
 * The deliberate cost: termination assumes the *connector* `parseRemoteQuery` calls through
 * (`resolveEntities`, `resolveMatchTerms`) answers deterministically for a given input while
 * `context` keeps changing — not that `parseRemoteQuery` itself promises this. It is
 * network-backed, awaiting a remote service's ranking and availability, and the degraded path is
 * specifically bimodal: an entity that fails to resolve on one call and resolves on the next
 * (e.g. under rate-limiting) yields a structurally *different* proposal, not the same answer
 * twice. If a connector ever disagreed with itself between two calls milliseconds apart, an
 * unstable-`context` caller would loop again, silently, without the `resolving` flicker to warn
 * of it. That is the accepted cost of keeping re-parse-on-`context`-change (a user attaching a
 * source while text sits in the box still gets a fresh parse) instead of dropping `context` from
 * the deps.
 * Pinned by useRemoteQueryProposal.stability.test.tsx, both branches.
 */
export const useRemoteQueryProposal = (
  text: string,
  context: QueryTextContext,
  propertyPhrases?: readonly string[]
): RemoteProposalState => {
  const [state, setState] = useState<RemoteProposalState>(IDLE);
  /**
   * The trimmed text the current settled state already answers. A re-parse forced by a new
   * `context` identity alone keeps that answer on screen instead of flashing `resolving` over
   * it: the flash is wrong (we have a result for this exact text) and, being a value change, it
   * would restart the render cycle described above. A genuine text change still clears it, so a
   * stale proposal is never left standing for text the user has since edited.
   */
  const settledForText = useRef<string | null>(null);
  useEffect(() => {
    const trimmed = text.trim();
    if (!isRemoteQueryCandidate(trimmed, propertyPhrases)) { settledForText.current = null; setState(IDLE); return; }
    let live = true;
    const timer = window.setTimeout(() => {
      if (settledForText.current !== trimmed) setState(RESOLVING);
      // A bare resolved entity ref carries no verb; synthesize the same depth-0 lookup a `find <ref>` phrase would by asking `parseRemoteQuery` that exact question.
      const parseInput = isBareEntityRef(trimmed, propertyPhrases) ? `find ${trimmed}` : text;
      void parseRemoteQuery(parseInput, context).then((proposal) => {
        if (!live) return;
        settledForText.current = trimmed;
        setState((prev) => (proposal ? nextReady(prev, proposal) : IDLE));
      }).catch((error: unknown) => {
        if (!live) return;
        settledForText.current = trimmed;
        const message = errorMessage(error, String(error));
        setState((prev) => nextError(prev, message));
      });
    }, 200);
    return () => { live = false; window.clearTimeout(timer); };
  }, [text, context, propertyPhrases]);
  return state;
};
