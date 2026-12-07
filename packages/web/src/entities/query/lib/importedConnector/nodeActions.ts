import { LEAN_DOCS_PROPERTY, leanWikidataUrl } from "@semantra/core";

import { useGraphStore } from "@/entities/brain/store";
import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import type { NodeContextAction } from "@/entities/query/model/connector";
import { isWebAddress, nodeLink } from "@/features/scene/panels/modules/NodeDetails/nodeLink";
import { openAddress } from "@/shared/host/openAddress";

/**
 * Node actions offered on imported nodes, filled by whoever knows a Ready mapping's kinds: the
 * GitHub Connector's "Load commits" on a pull request. The `imported` connector reads this list
 * when its node menu opens, so a Connector that reads through it adds Tools without its id ever
 * appearing in generic code. Each action narrows itself with `appliesTo`.
 */
const siteOf = (href: string): string => new URL(href).hostname.replace(/^www\./, "");

/**
 * Opens the node's own page (its `url`, or another web address it carries) in a new tab, on its
 * site: what the Inspector's "Open on github.com" link did, now an action of the connector, so the
 * Explore menu offers it too. A host that opens addresses outside the app does it.
 */
export const openLinkAction: NodeContextAction = {
  id: "imported:open-link",
  label: "Open page",
  role: "open",
  title: "Opens in a new tab",
  href: (node) => nodeLink(node.id, node as unknown as Record<string, unknown>),
  // A Lean declaration's page has its own action ({@link leanDocsAction}): one row, not two.
  appliesTo: (node) =>
    node.properties?.[LEAN_DOCS_PROPERTY] === undefined && nodeLink(node.id, node as unknown as Record<string, unknown>) !== null,
  labelFor: (node) => {
    const link = nodeLink(node.id, node as unknown as Record<string, unknown>);
    return link ? `Open on ${siteOf(link)}` : "Open page";
  },
  run: ({ nodeId }) => {
    const graph = useGraphStore.getState().brain.graph;
    const link = graph.hasNode(nodeId) ? nodeLink(nodeId, graph.getNodeAttributes(nodeId) as unknown as Record<string, unknown>) : null;
    if (link) openAddress(link);
  },
};

const docsPageOf = (properties: Record<string, unknown> | undefined): string | null => {
  const page = properties?.[LEAN_DOCS_PROPERTY];
  return typeof page === "string" && isWebAddress(page) ? page : null;
};

/** A Lean declaration's page in the Mathlib docs, opened in a new tab (#269): its address is the node's `docsUrl`. */
export const leanDocsAction: NodeContextAction = {
  id: "lean:open-docs",
  label: "Open Mathlib docs",
  role: "open",
  title: "Opens the declaration's page in the Mathlib docs, in a new tab",
  href: (node) => docsPageOf(node.properties),
  appliesTo: (node) => docsPageOf(node.properties) !== null,
  run: ({ nodeId }) => {
    const graph = useGraphStore.getState().brain.graph;
    const page = graph.hasNode(nodeId) ? docsPageOf((graph.getNodeAttributes(nodeId) as BrainNodeAttributes).properties) : null;
    if (page) openAddress(page);
  },
};

/**
 * A node's Wikidata page (#280), built from the id it carries (`wikidata: "Q189136"`) the way Open
 * Mathlib docs is built from its docs address: no lookup, just the address.
 */
export const leanWikidataAction: NodeContextAction = {
  id: "lean:open-wikidata",
  label: "Open on Wikidata",
  role: "open",
  title: "Opens the node's page on Wikidata, in a new tab",
  href: (node) => leanWikidataUrl(node.properties),
  appliesTo: (node) => leanWikidataUrl(node.properties) !== null,
  run: ({ nodeId }) => {
    const graph = useGraphStore.getState().brain.graph;
    const page = graph.hasNode(nodeId) ? leanWikidataUrl((graph.getNodeAttributes(nodeId) as BrainNodeAttributes).properties) : null;
    if (page) openAddress(page);
  },
};

const actions: NodeContextAction[] = [openLinkAction, leanDocsAction, leanWikidataAction];

/** Adds an action to every imported node it applies to; returns how to take it back. */
export const registerImportedNodeAction = (action: NodeContextAction): (() => void) => {
  const existing = actions.findIndex((candidate) => candidate.id === action.id);
  if (existing >= 0) actions.splice(existing, 1);
  actions.push(action);
  return () => {
    const index = actions.indexOf(action);
    if (index >= 0) actions.splice(index, 1);
  };
};

/** The registered actions, in registration order. */
export const importedNodeActions = (): readonly NodeContextAction[] => actions;
