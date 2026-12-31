import { generateUUID } from "@semantra/core";
import { ANSWER_LIMITS, HISTORY_LIMITS, type AnswerLink, type AnswerNode, type Exchange, type NameCandidate, type Plan } from "@semantra/core/api";
import { create } from "zustand";

import { AnswerError, requestAnswer } from "./answerClient";
import { applyPlan } from "./applyPlan";
import { askGateOf, type AskGate } from "./askGate";
import { answerRankingOf, type RankedAnswer } from "./compileRank";
import { planLocally } from "./localAsk";
import { withPassages } from "./notePassages";
import { PlannerError, requestPlanTurn } from "./planClient";
import { readPlannerScene } from "./readPlannerScene";
import { runPlanner, type PlannerOutcome } from "./runPlanner";

import { useGraphStore } from "@/entities/brain/store";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
import { IMPORTED_DATASET_PROPERTY } from "@/entities/query/lib/importedConnector/datasetGraph";
import { haveNoteTexts, readNoteAt, type FileNodeAt } from "@/entities/query/lib/importedConnector/fileNodes";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { isRankedLabelQuery } from "@/entities/query/model/rankedLabels";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { claimFrameRequest } from "@/features/scene/camera/resultFraming";
import { resolveProducerTargets } from "@/features/scene/derivation/resolveProducerTargets";
import { errorMessage } from "@/shared/lib/errors";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";

/**
 * Ask as a conversation: each question is a turn that plans, draws and is answered, and the next one is
 * asked knowing the last few. A turn's queries stay in Scene Queries; the newest answer is the one lit,
 * and an older one can be lit again. A store, not component state: the palette asks, the Ask Panel shows.
 */

/** Nodes the answer is about that hide queries from before it still keep off screen. */
export interface CoveredNodes {
  count: number;
  queryIds: string[];
}

/** The written answer of a turn. `labels` names every node it may cite. */
export type PlanAnswer =
  | { status: "loading" }
  /** Nothing to write: the plan only changed the view, or it was made on this device. */
  | { status: "none" }
  | { status: "done"; text: string; labels: Record<string, string>; /** Notes whose words it was written from. */ passages: number }
  | { status: "failed"; message: string; gate?: AskGate };

export interface AskTurn {
  id: string;
  prompt: string;
  phase: "planning" | "done" | "error";
  /** `planning`: what it is doing, in a few words. */
  status: string;
  /** `done` */
  plan?: Plan;
  /** What was done to the Scene, a line a step. */
  did: string[];
  /** Steps that could not run, and why. */
  problems: string[];
  /** What a rank, path or read step found. */
  ranked?: RankedAnswer;
  answer: PlanAnswer;
  covered?: CoveredNodes;
  /** The queries that light this turn's answer. */
  lightIds: string[];
  /** The nodes it was about, in order: what "the second one" means in the next question. */
  about: NameCandidate[];
  followUps: string[];
  /** Planned on this device: why the model did not. */
  local?: string;
  /** `error` */
  message?: string;
  gate?: AskGate;
}

interface PlannerStore {
  turns: AskTurn[];
  /** The turn whose answer is lit in the Scene. */
  litId: string | null;
  /** A question written elsewhere (the palette) for the Panel to send. */
  draft: string | null;
  propose: (prompt: string) => void;
  takeDraft: () => string | null;
  ask: (prompt: string, context: QueryTextContext) => Promise<void>;
  /** Ask a turn's question afresh. A turn that drew nothing gives way to the new one. */
  askAgain: (id: string, context: QueryTextContext) => Promise<void>;
  /** Light an older turn's answer again, and only it. */
  light: (id: string) => Promise<void>;
  /** Switch off the earlier hides that cover a turn's answer. */
  uncover: (id: string) => Promise<void>;
  /** Stop the question in flight; it leaves the conversation when it had not run yet. */
  cancel: () => void;
  /** Forget the conversation. What it drew stays in Scene Queries. */
  clear: () => void;
}

let inFlight: AbortController | null = null;

/**
 * The nodes the plan left on screen and the links among them, read as the Scene reads them: a
 * pipeline query is walked live, so it has no registry record to wait for, and a remote one
 * registered its result before `applyPlan` returned. A hide query holds what it took off, so a plan
 * that only hides left everything else. More than the answer's node cap: `first`, then the most
 * linked; `matched` says how many there were. `covered` is what an earlier hide still keeps off
 * screen: the answer is about those nodes too, and the card offers to bring them back.
 */
const shownNodesAndLinks = (
  queryIds: readonly string[],
  first: readonly string[] = []
): { nodes: AnswerNode[]; links: AnswerLink[]; matched: number; covered?: CoveredNodes } => {
  const brain = useGraphStore.getState().brain;
  const graph = brain.graph;
  const queries = useNamedQueryStore.getState().queries;
  const targetsOf = (query: NamedQuery) => resolveProducerTargets(brain, query)?.nodes ?? [];
  const mine = queries.filter((query) => queryIds.includes(query.id));
  const drew = mine.filter((query) => query.action !== "hide");
  const hides = queries.filter((query) => query.action === "hide" && query.enabled !== false);
  const earlier = drew.length > 0 ? hides.filter((query) => !queryIds.includes(query.id)) : [];
  const hidden = new Set(hides.filter((query) => !earlier.includes(query)).flatMap((query) => [...targetsOf(query)]));
  const shown = new Set<string>();
  const show = (id: string) => {
    if (graph.hasNode(id) && !hidden.has(id)) shown.add(id);
  };
  first.forEach(show);
  if (drew.length > 0) for (const query of drew) targetsOf(query).forEach(show);
  else if (mine.length > 0) graph.forEachNode((id) => show(String(id)));
  const matched = shown.size;
  const covering = earlier.filter((query) => [...targetsOf(query)].some((id) => shown.has(id)));
  const under = new Set(covering.flatMap((query) => [...targetsOf(query)].filter((id) => shown.has(id))));
  const covered = under.size > 0 ? { count: under.size, queryIds: covering.map((query) => query.id) } : undefined;
  let kept = [...shown];
  if (matched > ANSWER_LIMITS.nodes) {
    const lead = new Set(first);
    const links = new Map(kept.map((id) => [id, graph.edges(id).length]));
    kept.sort((a, b) => Number(lead.has(b)) - Number(lead.has(a)) || links.get(b)! - links.get(a)!);
    kept = kept.slice(0, ANSWER_LIMITS.nodes);
  }
  const ids = new Set(kept);
  const nodes = [...ids].map((id) => {
    const attrs = graph.getNodeAttributes(id);
    return { id, label: String(attrs?.label ?? id).slice(0, 300), kind: String(attrs?.type ?? "").slice(0, 100) };
  });
  const links: AnswerLink[] = [];
  graph.forEachEdge((_key, attrs, source, target) => {
    if (ids.has(source) && ids.has(target) && links.length < ANSWER_LIMITS.links) {
      links.push({ source, target, relation: String(attrs?.type ?? "").slice(0, 100) });
    }
  });
  return { nodes, links, matched, ...(covered ? { covered } : {}) };
};

/** The vault note a node was read from, or null for a node that is no vault note. */
const noteAt = (id: string): FileNodeAt | null => {
  const attrs = useGraphStore.getState().brain.graph.getNodeAttributes(id);
  const properties = attrs?.properties ?? {};
  const datasetId = properties[IMPORTED_DATASET_PROPERTY];
  const path = properties.path;
  if (typeof datasetId !== "string" || typeof path !== "string" || !/\.md$/i.test(path)) return null;
  return { datasetId, path };
};

const MARKER = / ?\[n:[^\]]+\]/g;

/** The last few turns as the model reads them: what was asked, what was said, and the nodes it was about. */
export const historyOf = (turns: readonly AskTurn[]): Exchange[] =>
  turns
    .filter((turn) => turn.phase === "done")
    .slice(-HISTORY_LIMITS.exchanges)
    .map((turn) => ({
      question: turn.prompt.slice(0, HISTORY_LIMITS.question),
      answer: (turn.answer.status === "done" ? turn.answer.text.replace(MARKER, "") : [turn.plan?.explanation ?? "", ...turn.did].join(" ")).slice(
        0,
        HISTORY_LIMITS.answer
      ),
      nodes: turn.about.slice(0, HISTORY_LIMITS.nodes),
    }));

/** Effects that light nodes up. A hide or a Grouping is the person's change to the view and outlives its turn. */
const LIGHTS: ReadonlySet<string> = new Set(["highlight", "label", "dim", "attract"]);

const setEnabled = async (ids: readonly string[], enabled: boolean) => {
  for (const id of ids) await runQueryCommand({ family: "traversal", kind: "setEnabled", id, enabled });
};

const uniqueStops = (ranked: RankedAnswer) => [
  ...new Map([...ranked.about, ...ranked.chains.flatMap((chain) => chain.stops), ...ranked.apart].map((stop) => [stop.id, stop])).values(),
];

/** What the camera goes to: the list, for an answer that is one, else everything it is about. */
const nodesToFrame = (ranked: RankedAnswer | undefined, about: readonly { id: string }[]): string[] =>
  (ranked?.rows.length ? ranked.rows : about).map((stop) => stop.id);

/** `light`'s ids for an older answer: only the newest one carries names and numbers on the graph. */
const withoutRankNames = (ids: readonly string[]): string[] => {
  const names = new Set(useNamedQueryStore.getState().queries.filter(isRankedLabelQuery).map((query) => query.id));
  return ids.filter((id) => !names.has(id));
};

const cameraMoves = () => useCameraControlsStore.getState().cameraMoveGeneration;

export const usePlannerStore = create<PlannerStore>((set, get) => {
  const change = (id: string, patch: Partial<AskTurn>) =>
    set((state) => ({ turns: state.turns.map((turn) => (turn.id === id ? { ...turn, ...patch } : turn)) }));

  const planTurn = async (
    id: string,
    prompt: string,
    context: QueryTextContext,
    history: readonly Exchange[],
    signal: AbortSignal
  ): Promise<PlannerOutcome & { local?: string; gate?: AskGate }> => {
    const onStatus = (status: string) => {
      if (!signal.aborted) change(id, { status });
    };
    await Promise.all((context.dataSources ?? []).filter((source) => source.attached).map((source) => haveNoteTexts(source.sourceId)));
    const { scene, compileContext } = readPlannerScene(context);
    try {
      return await runPlanner(prompt, { requestTurn: requestPlanTurn, scene, compileContext, history, onStatus }, signal);
    } catch (error) {
      // Only when the server cannot plan (no model key, not signed in, offline: the request itself
      // failed, which is what carries a cause), so a person with questions left always gets the model.
      if (!(error instanceof PlannerError) || error.cause === undefined || signal.aborted) throw error;
      const gate = askGateOf(error);
      onStatus("Planning on this device");
      const asked = await planLocally(prompt, compileContext, {
        sceneRoute: context.sceneRoute,
        // At a gate the person is waiting to hear about it: word rules alone, no model to load first.
        ...(gate ? { embed: null } : {}),
      });
      if (!asked) {
        throw new PlannerError(`${error.message} On this device you can ask "how is A connected to B" or "what is around A".`, { cause: error.cause });
      }
      if ("message" in asked) throw new PlannerError(asked.message, { cause: error.cause });
      return { ...asked.outcome, local: error.message, ...(gate ? { gate } : {}) };
    }
  };

  return {
    turns: [],
    litId: null,
    draft: null,

    propose: (prompt) => set({ draft: prompt.trim() || null }),
    takeDraft: () => {
      const { draft } = get();
      if (draft !== null) set({ draft: null });
      return draft;
    },

    ask: async (text, context) => {
      const prompt = text.trim();
      if (!prompt) return;
      get().cancel();
      const controller = new AbortController();
      inFlight = controller;
      const { signal } = controller;
      const id = generateUUID();
      const history = historyOf(get().turns);
      const movesWhenAsked = cameraMoves();
      set((state) => ({
        turns: [
          ...state.turns,
          { id, prompt, phase: "planning", status: "Reading the Scene", did: [], problems: [], answer: { status: "none" }, lightIds: [], about: [], followUps: [] },
        ],
      }));
      try {
        const { plan, compiled, local, gate } = await planTurn(id, prompt, context, history, signal);
        if (signal.aborted) return;
        const ranked = compiled.steps.flatMap((step) => (step.kind === "commands" && step.ranked ? [step.ranked] : []))[0];
        const stops = ranked ? uniqueStops(ranked) : [];
        const planned: Partial<AskTurn> = {
          phase: "done",
          plan,
          did: compiled.steps.map((step) => step.summary),
          problems: compiled.diagnostics.map((diagnostic) => diagnostic.message),
          ...(ranked ? { ranked } : {}),
          about: stops,
          followUps: ranked?.followUps ?? plan.suggestions,
          ...(local ? { local } : {}),
          ...(gate ? { gate } : {}),
        };
        if (compiled.steps.length === 0) {
          change(id, planned);
          return;
        }
        change(id, { status: "Drawing it" });
        const { activeSourceId } = context;
        const applied = await applyPlan(plan.label, compiled, activeSourceId ? { sourceId: activeSourceId } : {});
        const made = useNamedQueryStore.getState().queries.filter((query) => applied.queryIds.includes(query.id));
        const lightIds = made
          .filter((query) => query.producer.kind !== "remote" && LIGHTS.has(query.action ?? ""))
          .map((query) => query.id);
        if (lightIds.length > 0) {
          // One answer lit at a time: two paths at once read as one tangle.
          await setEnabled(get().turns.flatMap((turn) => (turn.id === id ? [] : turn.lightIds)), false);
          set({ litId: id });
        }
        change(id, { ...planned, lightIds });
        if (signal.aborted) return;
        // Moved since asking, the camera is the person's: the answer does not take it from them.
        const toFrame = nodesToFrame(ranked, stops);
        if (toFrame.length > 0 && cameraMoves() === movesWhenAsked) claimFrameRequest(toFrame);
        // A hide, a Grouping or a Timeline is its own answer, and a plan made here has no model to write one.
        if (local || applied.queryIds.length === 0 || (lightIds.length === 0 && !made.some((query) => query.producer.kind === "remote"))) return;
        change(id, { answer: { status: "loading" } });
        const { nodes, links, matched, covered } = shownNodesAndLinks(
          applied.queryIds,
          stops.map((stop) => stop.id)
        );
        if (nodes.length === 0) {
          change(id, { answer: { status: "none" } });
          return;
        }
        if (covered) change(id, { covered });
        try {
          // A stop of a path is explained where its note names the next one, so their names are searched for too.
          const words = [prompt, ...plan.steps.map((step) => step.about ?? ""), ...(ranked?.chains[0]?.stops ?? []).map((stop) => stop.label)].join(" ");
          const told = await withPassages(words, nodes, noteAt, readNoteAt);
          if (signal.aborted) return;
          const { text: written, cited, followUps } = await requestAnswer(
            {
              question: prompt,
              nodes: told,
              links,
              ...(history.length > 0 ? { history } : {}),
              ...(ranked?.rows.length ? { ranked: answerRankingOf(ranked) } : {}),
              ...(ranked && ranked.rows.length === 0 ? { chains: ranked.chains.map((chain) => chain.links) } : {}),
              ...(ranked ? {} : { matched }),
            },
            signal
          );
          if (signal.aborted) return;
          const labels = Object.fromEntries(nodes.map((node) => [node.id, node.label]));
          const passages = told.filter((node) => node.text !== undefined).length;
          // A ranking's own order leads; for anything else, what the answer named comes first.
          const named = cited.map((nodeId) => ({ id: nodeId, label: labels[nodeId] ?? nodeId }));
          const about = [...new Map([...(ranked?.rows.length ? [...stops, ...named] : [...named, ...stops])].map((stop) => [stop.id, stop])).values()];
          change(id, { answer: { status: "done", text: written, labels, passages }, about, ...(followUps.length > 0 ? { followUps } : {}) });
        } catch (error) {
          if (signal.aborted) return;
          const message = error instanceof AnswerError ? error.message : "Could not write an answer right now.";
          const answerGate = askGateOf(error);
          change(id, { answer: { status: "failed", message, ...(answerGate ? { gate: answerGate } : {}) } });
        }
      } catch (error) {
        if (signal.aborted) return;
        if (!(error instanceof PlannerError)) console.error("Ask failed", error);
        const gate = askGateOf(error);
        change(id, { phase: "error", message: errorMessage(error, "Could not answer that right now."), ...(gate ? { gate } : {}) });
      } finally {
        if (inFlight === controller) inFlight = null;
      }
    },

    askAgain: async (id, context) => {
      const turn = get().turns.find((entry) => entry.id === id);
      if (!turn) return;
      if (turn.lightIds.length === 0) set((state) => ({ turns: state.turns.filter((entry) => entry !== turn) }));
      await get().ask(turn.prompt, context);
    },

    light: async (id) => {
      const { turns } = get();
      const turn = turns.find((entry) => entry.id === id);
      if (!turn || turn.lightIds.length === 0) return;
      set({ litId: id });
      await setEnabled(turns.flatMap((entry) => (entry.id === id ? [] : entry.lightIds)), false);
      await setEnabled(turn === turns.at(-1) ? turn.lightIds : withoutRankNames(turn.lightIds), true);
      const toFrame = nodesToFrame(turn.ranked, turn.about);
      if (toFrame.length > 0) claimFrameRequest(toFrame);
    },

    uncover: async (id) => {
      const covered = get().turns.find((turn) => turn.id === id)?.covered;
      if (!covered) return;
      await setEnabled(covered.queryIds, false);
      change(id, { covered: undefined });
    },

    cancel: () => {
      if (!inFlight) return;
      inFlight.abort();
      inFlight = null;
      set((state) => ({
        turns: state.turns.flatMap((turn) =>
          turn.phase === "planning" ? [] : [turn.answer.status === "loading" ? { ...turn, answer: { status: "none" as const } } : turn]
        ),
      }));
    },

    clear: () => {
      get().cancel();
      set({ turns: [], litId: null });
    },
  };
});
