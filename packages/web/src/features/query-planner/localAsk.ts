import { cosine, EMBED_MODEL } from "@semantra/core";
import type { NameCandidate, Plan, Selector } from "@semantra/core/api";

import { compilePlan, type CompiledPlan, type PlanCompileContext } from "./compilePlan";
import { LOCAL_ASK_EXAMPLES, type LocalAskKind } from "./localAskExamples";
import type { PlannerOutcome } from "./runPlanner";
import { nameCandidates, spokenName } from "./sceneDigest";

import { pathCommandForEnds } from "@/entities/query/command/text/pathVerb";
import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
import { embedNotice } from "@/entities/query/lib/importedConnector/embedNotice";
import { loadEmbedRunner } from "@/entities/query/lib/importedConnector/loadEmbedRunner";
import { setTimeout } from "@/shared/lib/timers";

/**
 * The free helper (ticket 299): "how is X connected to Y" draws the path, "what is around X"
 * lights X and its neighbours, on the device with no model call. Which of the two is told by the
 * Similar model when it is up (the question's vector against the examples', nearest wins under a
 * threshold) and by word rules when it is not; the ends are found by the planner's own name matching.
 * Anything else gives null: the caller says Ask in plain words is Pro.
 */

export type Embed = (text: string) => Promise<Float32Array>;

/** Cosine (vectors are normalised) under which a question is none of the kinds. */
export const LOCAL_ASK_THRESHOLD = 0.5;
/** How long the model gets before the word rules decide. */
const EMBED_BUDGET_MS = 4000;

/** The Similar model. Only while it is up: a question never starts it, which can be a 135 MB download. */
const similarEmbed: Embed = async (text) => {
  const runner = await loadEmbedRunner();
  return runner.run("embed", { model: EMBED_MODEL.model, dtype: EMBED_MODEL.dtype, revision: EMBED_MODEL.revision, text });
};

const exampleVectors = new WeakMap<Embed, Promise<Array<{ kind: LocalAskKind; vector: Float32Array }>>>();

const vectorsOfExamples = (embed: Embed) => {
  let cached = exampleVectors.get(embed);
  if (!cached) {
    cached = (async () => {
      const out: Array<{ kind: LocalAskKind; vector: Float32Array }> = [];
      for (const kind of Object.keys(LOCAL_ASK_EXAMPLES) as LocalAskKind[]) {
        for (const text of LOCAL_ASK_EXAMPLES[kind]) out.push({ kind, vector: await embed(text) });
      }
      return out;
    })();
    cached.catch(() => exampleVectors.delete(embed));
    exampleVectors.set(embed, cached);
  }
  return cached;
};

/** The kind of the nearest example, or null when none is near enough. */
export const kindByMeaning = async (prompt: string, embed: Embed): Promise<LocalAskKind | null> => {
  const [examples, query] = await Promise.all([vectorsOfExamples(embed), embed(prompt)]);
  let best: { kind: LocalAskKind; score: number } | null = null;
  for (const example of examples) {
    const score = cosine(query, example.vector);
    if (!best || score > best.score) best = { kind: example.kind, score };
  }
  return best && best.score >= LOCAL_ASK_THRESHOLD ? best.kind : null;
};

const AROUND = /\b(around|about|near|nearby|neighbou?rs?|surround\w*|next to|close to)\b/i;
const STRONG_CONNECTED = /\b(between|path|route|from\b.+\bto|how (is|are|do|does))\b/i;
const WEAK_CONNECTED = /\b(connect\w*|links?|linked|relat\w+)\b/i;

/** The word rules, when there is no model: between, connected, to / around, about, near. */
export const kindByWords = (prompt: string): LocalAskKind | null => {
  if (STRONG_CONNECTED.test(prompt)) return "connected";
  if (AROUND.test(prompt)) return "around";
  return WEAK_CONNECTED.test(prompt) ? "connected" : null;
};

/** Words that say what is asked, never a name. */
const ASKING = new Set(
  "connected connect connects connection link links linked related relate relates path route between around about near nearby neighbour neighbours neighbor neighbors surround surrounds surrounding next close show tell find draw trace shortest write".split(" ")
);

/**
 * The nodes the question names, in the order it names them: every name it says in full, the longest
 * first so "Machine Learning" is not also "Learning Rate", then one per word left over, that word's
 * best match (`nameCandidates`). None twice.
 */
const endsOf = (prompt: string, context: PlanCompileContext): NameCandidate[] => {
  const vocabulary = { kinds: context.kinds, fields: context.fields };
  const ends = new Map<string, { at: number; end: NameCandidate }>();
  let left = ` ${spokenName(prompt.replace(/[^\p{L}\p{N}_.#/-]+/gu, " ")).replace(/\.(?= |$)/g, " ")} `;
  const names = context.nodes
    .map((node) => ({ node, name: spokenName(node.label ?? "") }))
    .filter(({ name }) => name.includes(" ") && left.includes(` ${name} `))
    .sort((a, b) => b.name.length - a.name.length);
  for (const { node, name } of names) {
    const at = left.indexOf(` ${name} `);
    if (at < 0) continue;
    ends.set(node.id, { at, end: { id: node.id, label: node.label ?? node.id, ...(node.type ? { kind: node.type } : {}) } });
    left = left.slice(0, at + 1) + " ".repeat(name.length) + left.slice(at + 1 + name.length);
  }
  for (const { 0: word, index: at } of left.matchAll(/[\p{L}\p{N}_.#-]+/gu)) {
    if (word.length < 3 || ASKING.has(word)) continue;
    const [best] = nameCandidates(word, context.nodes, vocabulary);
    if (best && !ends.has(best.id)) ends.set(best.id, { at, end: best });
  }
  return [...ends.values()].sort((a, b) => a.at - b.at).map(({ end }) => end);
};

const entity = (end: NameCandidate): Selector => ({ op: "entity", id: end.id, label: end.label });

const noSteps = (label: string, message: string): PlannerOutcome => ({
  plan: { label, explanation: message, steps: [], unresolved: [], warnings: [], suggestions: [] },
  compiled: { steps: [], diagnostics: [] },
});

const connectedOutcome = (
  from: NameCandidate,
  to: NameCandidate,
  sceneRoute: QueryTextContext["sceneRoute"]
): PlannerOutcome => {
  const label = `How ${from.label} connects to ${to.label}`;
  const picked = (end: NameCandidate) => ({ id: end.id, label: end.label, origin: "graph" as const });
  const made = pathCommandForEnds({ from: [picked(from)], to: [picked(to)] }, { sceneRoute }, null);
  if (!made) return noSteps(label, `No path between ${from.label} and ${to.label} is drawn in this Scene.`);
  const plan: Plan = {
    label,
    explanation: "",
    steps: [{ step: "path", from: entity(from), to: entity(to) }],
    unresolved: [],
    warnings: [],
    suggestions: [],
  };
  const compiled: CompiledPlan = {
    steps: [{ index: 0, kind: "commands", summary: `Draw the path from ${from.label} to ${to.label}`, commands: [made.command] }],
    diagnostics: [],
  };
  return { plan, compiled };
};

const aroundOutcome = (ends: NameCandidate[], context: PlanCompileContext): PlannerOutcome => {
  const names = ends.map((end) => end.label).join(" and ");
  const inner: Selector = ends.length === 1 ? entity(ends[0]) : { op: "or", of: ends.map(entity) };
  const plan: Plan = {
    label: `Around ${names}`,
    explanation: "",
    steps: [{ step: "effect", verb: "highlight", target: { op: "neighbors", of: [inner] } }],
    unresolved: [],
    warnings: [],
    suggestions: [],
  };
  return { plan, compiled: compilePlan(plan, context) };
};

export type LocalAsk = { outcome: PlannerOutcome } | { message: string } | null;

/**
 * Plan a question on the device. `embed` undefined is the Similar model if it is up; null is none (word
 * rules only). Returns null when the question is neither kind; a message when it is one but names nothing
 * this Scene has.
 */
export const planLocally = async (
  prompt: string,
  context: PlanCompileContext,
  options: { embed?: Embed | null; sceneRoute?: QueryTextContext["sceneRoute"] } = {}
): Promise<LocalAsk> => {
  const embed = options.embed === undefined ? (embedNotice.isUp() ? similarEmbed : null) : options.embed;
  let kind: LocalAskKind | null | undefined;
  if (embed) {
    try {
      kind = await Promise.race([
        kindByMeaning(prompt, embed),
        new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), EMBED_BUDGET_MS)),
      ]);
    } catch {
      kind = undefined;
    }
  }
  // undefined: no model, or it failed or was slow; null: the model heard neither kind.
  if (kind === undefined) kind = kindByWords(prompt);
  if (!kind) return null;

  const ends = endsOf(prompt, context);
  if (ends.length === 0) return { message: "I could not find a node in this Scene with a name in your question." };
  if (kind === "connected" && ends.length >= 2) {
    return { outcome: connectedOutcome(ends[0], ends[1], options.sceneRoute) };
  }
  if (kind === "connected" && STRONG_CONNECTED.test(prompt) && !AROUND.test(prompt) && /\b(between|path|route|from)\b/i.test(prompt)) {
    return { message: `Name two nodes to connect. I found only ${ends[0].label}.` };
  }
  return { outcome: aroundOutcome(ends.slice(0, 2), context) };
};
