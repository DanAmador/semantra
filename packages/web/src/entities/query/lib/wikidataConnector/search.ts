import wdk from "wikibase-sdk/wikidata.org";

import { parseWikidataEntityId } from "./identity";
import { parseWikidataPathSearchText } from "./pathIntent";
import { wikidataPathCore } from "./proposal";
import { wikimediaHeaders } from "./sparql";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import type { CommandCandidate } from "@/entities/query/command/text/queryTextTypes";
import { structuralCandidate } from "@/entities/query/command/text/structuralCandidate";
import { proposalForPlan } from "@/entities/query/lib/remoteHost";
import { sceneKindTerms } from "@/entities/query/lib/sceneKindTerms";
import {
  LOOKUP_LIMIT_DEFAULT,
  type RemoteOperation,
  type RemoteQueryPlan,
  type ResolvedEntity,
} from "@/entities/query/model/remoteQuery";
import { sendRequest } from "@/shared/api/network";
import { queryClient } from "@/shared/api/queryClient";
import { wikidataSearchQueryKey } from "@/shared/api/queryKeys";


interface WikidataSearchHit {
  id?: string;
  label?: string;
  description?: string;
  /** What `wbsearchentities` matched: the label, or ONE alias (`Vesuvius` for Mount Vesuvius). */
  match?: { type?: string; text?: string };
}

/**
 * How far a scene-kind match may lift a hit, in ranking-score units (one unit is one place in
 * Wikidata's own order, or a tenfold QID gap). Deliberately small: affinity breaks near-ties
 * between comparable hits, it never overturns a clear lead.
 */
const SCENE_AFFINITY_NUDGE = 1.5;

/**
 * Items that ARE a name or an index rather than the thing named: nobody typing "Einstein" wants
 * the family-name item. Read off the description `wbsearchentities` already returns.
 */
const NAME_OR_INDEX_ITEM_RE =
  /\b(?:family name|given name|disambiguation page|wikimedia (?:list article|category|template)|scholarly article)\b/i;

/** Magnitude used for a hit whose id is not a numeric QID: ranks it like a very recent bulk import. */
const UNKNOWN_QID_MAGNITUDE = 12;

/** log10 of the numeric QID: small for items created from Wikipedia articles, large for bulk imports. */
const qidMagnitude = (id?: string): number => {
  const n = Number(id?.slice(1));
  return Number.isFinite(n) && n > 0 ? Math.log10(n) : UNKNOWN_QID_MAGNITUDE;
};

/**
 * The most the QID notability proxy may move a hit, in ranking-score units (places in
 * Wikidata's own order). Measured from the oldest hit in the same result set and capped, so
 * a huge QID gap can nudge a few places but never overturns Wikidata's order outright.
 */
const QID_NUDGE_CAP = 3;

/** Name tiers, compared before any score: exact name, exact name item, partial, partial name item. */
const EXACT_TIER = 0;
const PARTIAL_TIER = 2;
const NAME_ITEM_PENALTY = 1;

/**
 * Re-rank `wbsearchentities` hits (2026-09-27 ruling: one Enter now runs the top hit, so the
 * top hit must be the obvious entity). In order of precedence:
 *
 * 1. Name match. A hit whose label, or the alias the search matched (`match.text`), equals the
 *    search (ignoring case) beats a partial match. The alias half is what keeps Mount Vesuvius
 *    first for "Vesuvius" without any scene help.
 * 2. Name and index items (family name, given name, disambiguation page, scholarly article)
 *    drop below real entities in the same name tier.
 * 3. Relevance: Wikidata's own order, blended with the QID number as a notability proxy
 *    (score = API place + log10(QID) above the oldest hit, capped at {@link QID_NUDGE_CAP}), so a
 *    far older entity can overtake a recent homonym the API put a few places above it (the sushi
 *    dish over a 2012 album, the planet over a car marque) without overturning a clear lead.
 * 4. Scene-kind affinity: a hit whose label or description mentions a kind already on screen
 *    gets a small nudge ({@link SCENE_AFFINITY_NUDGE}) that only decides near-ties. It used to
 *    be the FIRST tier, which put a portrait of Charles Babbage above the mathematician once
 *    Ada Lovelace's neighbourhood (which has paintings in it) was on screen.
 *
 * Remaining ties keep API order. Exported for its unit tests.
 */
export const rankWikidataHits = <Hit extends WikidataSearchHit>(
  search: string,
  hits: Hit[],
  contextTerms?: ReadonlySet<string>
): Hit[] => {
  const q = search.trim().toLowerCase();
  const isExact = (hit: Hit): boolean =>
    [hit.label, hit.match?.text].some((text) => text !== undefined && text.trim().toLowerCase() === q);
  const mentionsSceneKind = (hit: Hit): boolean => {
    if (!contextTerms || contextTerms.size === 0) return false;
    const haystack = `${hit.label ?? ""} ${hit.description ?? ""}`.toLowerCase();
    for (const term of contextTerms) {
      if (term && haystack.includes(term)) return true;
    }
    return false;
  };
  const oldest = Math.min(...hits.map((hit) => qidMagnitude(hit.id)));
  const qidNudge = (hit: Hit): number => Math.min(qidMagnitude(hit.id) - oldest, QID_NUDGE_CAP);
  return hits
    .map((hit, index) => ({
      hit,
      index,
      tier:
        (isExact(hit) ? EXACT_TIER : PARTIAL_TIER) +
        (NAME_OR_INDEX_ITEM_RE.test(hit.description ?? "") ? NAME_ITEM_PENALTY : 0),
      score: index + qidNudge(hit) - (mentionsSceneKind(hit) ? SCENE_AFFINITY_NUDGE : 0),
    }))
    .sort((a, b) => a.tier - b.tier || a.score - b.score || a.index - b.index)
    .map(({ hit }) => hit);
};

export const searchWikidataResolvedEntities = async (query: string): Promise<ResolvedEntity[]> =>
  (await fetchWikidataSearchHits(query.trim()))
    .filter((entity): entity is Required<Pick<WikidataSearchHit, "id">> & WikidataSearchHit => Boolean(entity.id?.startsWith("Q")))
    .map((entity) => ({ id: entity.id, label: entity.label ?? entity.id, ...(entity.description ? { description: entity.description } : {}) }));

const fetchWikidataSearchHits = async (search: string): Promise<WikidataSearchHit[]> => {
  // RAW hits are what's cached; ranking happens on the way out so a cached
  // search still re-ranks against the CURRENT scene's kinds.
  const raw = await queryClient.fetchQuery({
    queryKey: wikidataSearchQueryKey(search),
    queryFn: async () => {
      const url = wdk.searchEntities({ search, language: "en", limit: 6, type: "item" });
      const headers = wikimediaHeaders();
      const response = await sendRequest(url, { headers });
      if (!response.ok) throw new Error(`Wikidata search failed (${response.status})`);
      const data = (await response.json()) as { search?: WikidataSearchHit[] };
      return data.search ?? [];
    },
    staleTime: 5 * 60_000,
  });
  return rankWikidataHits(search, raw, sceneKindTerms());
};

/**
 * Resolve one path endpoint term to its `{id?, label}`. A bare QID resolves
 * synchronously (no network); any other term of length ≥ 2 takes the top
 * `wbsearchentities` hit (abortable via `signal`); a too-short unparseable term
 * resolves to no id, leaving the raw term as its label. Both endpoints of a
 * `path A to B` search run this identically — extracted so the left and right
 * arms can't drift.
 */
const resolveTermToEntity = async (
  term: string,
  signal: AbortSignal
): Promise<{ id?: string; label: string }> => {
  const parsedId = parseWikidataEntityId(term);
  if (parsedId) return { id: parsedId, label: term };
  if (term.length < 2) return { label: term };
  // limit 6 (not 1): the API's own top hit can be an obscure homonym; take the
  // best hit after the same re-rank the visible suggestion list uses.
  const url = wdk.searchEntities({ search: term, language: "en", limit: 6, type: "item" });
  const res = await sendRequest(url, { headers: wikimediaHeaders(), signal });
  if (res.ok) {
    const data = (await res.json()) as {
      search?: Array<{ id?: string; label?: string; description?: string }>;
    };
    const first = rankWikidataHits(term, data.search ?? [], sceneKindTerms())[0];
    if (first?.id) return { id: first.id, label: first.label ?? first.id };
  }
  return { label: term };
};

/**
 * Live `wbsearchentities` label search → palette candidates that mint remote
 * plans. Moved out of `CommandPalette` (N6/D1) so the palette stays
 * connector-agnostic. Abortable via the passed signal so stale responses can't
 * clobber fresher input.
 *
 * `source` is the host the palette already resolved (active-source-first). It is
 * needed because a plan names its `{sourceId, sourceName}` binding: a candidate
 * cannot be a runnable instruction without knowing which attached source will
 * serve it. Without a host the connector cannot bind a plan, so it offers
 * nothing rather than a row that would fail on Enter.
 */
export const searchWikidataEntities = async ({
  query,
  signal,
  source,
}: {
  query: string;
  signal: AbortSignal;
  source?: { sourceId: string; sourceName: string };
}): Promise<CommandCandidate[]> => {
  const search = query.trim();
  if (search.length < 3 || !source) return [];
  const planFor = (operation: RemoteOperation): RemoteQueryPlan => ({
    kind: "remote",
    connectorId: "wikidata",
    sourceId: source.sourceId,
    sourceName: source.sourceName,
    operation,
  });

  const pathTerms = parseWikidataPathSearchText(search);
  if (pathTerms) {
    const { leftTerm, rightTerm, intent } = pathTerms;

    const [left, right] = await Promise.all([
      resolveTermToEntity(leftTerm, signal),
      resolveTermToEntity(rightTerm, signal),
    ]);

    if (left.id && right.id) {
      // `semanticMode` is not carried on the plan: `beam` IS "an intent is
      // present" (the connector derives the mode from it), so storing both would
      // let a plan say `strict` while carrying an intent. The operation,
      // explanation, chips, variant id, and label are the shared path-proposal
      // core (see `wikidataPathCore`) — the same one `suggestCommands` builds
      // from bare QIDs; only this channel's name resolution and hand-rolled
      // (bare-id) candidate shape stay local.
      const core = wikidataPathCore(
        {
          left: { id: left.id, label: left.label },
          right: { id: right.id, label: right.label },
          ...(intent ? { intent } : {}),
        },
        source.sourceName
      );
      const command: QueryCommand = {
        family: "remote",
        proposal: proposalForPlan(planFor(core.operation), core.explanation),
      };
      return [
        structuralCandidate({
          sourceText: query,
          // The `wikidata-path:` id is pinned verbatim (not the `text:` scheme):
          // it is this async channel's own candidate identity, distinct from the
          // sync `suggestCommands` path row so the two don't de-dupe into one.
          id: core.variantId,
          variantId: core.variantId,
          label: core.label,
          hint: `Find path between ${left.id} (${left.label}) and ${right.id} (${right.label})`,
          commands: [command],
          chips: core.chips,
          confidence: 0.99,
        }),
      ];
    }
    return [];
  }
  const hits = await fetchWikidataSearchHits(search);
  // fetchQuery has no external-signal support, so a stale keystroke's request may
  // still resolve after being superseded. Preserve the palette's cancellation
  // contract by discarding (not throwing) once the caller has moved on.
  if (signal.aborted) return [];
  return hits
    .filter((entity) => entity.id?.startsWith("Q"))
    .map<CommandCandidate>((entity) => {
      const label = entity.label ?? entity.id!;
      // A palette entity hit is `lookup` at depth 0 — the entity alone, no
      // neighbors. That IS the former `connectorSeed`: seed and expand were only
      // ever one operation at two depths, which is why the seed+expand compound
      // workaround disappears with them.
      const command: QueryCommand = {
        family: "remote",
        proposal: proposalForPlan(
          planFor({
            kind: "lookup",
            entity: {
              id: entity.id!,
              label,
              ...(entity.description ? { description: entity.description } : {}),
            },
            depth: 0,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          }),
          `Bring ${label} into the Scene from ${source.sourceName}.`
        ),
      };
      // The `wikidata-search:` id is pinned verbatim — the palette prefix-matches
      // it to slice the entity id, route edit-vs-run, and render the chevron.
      const variantId = `wikidata-search:${entity.id}`;
      return structuralCandidate({
        sourceText: query,
        id: variantId,
        variantId,
        label,
        hint: entity.description ? `${entity.id} · ${entity.description}` : entity.id!,
        commands: [command],
        chips: [{ kind: "query", label: entity.label ?? entity.id! }],
        confidence: 0.97,
      });
    });
};
