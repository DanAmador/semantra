import { GitBranch, Loader2, Plus, Shuffle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { pathProposal, remoteHostForSource } from "@/entities/query/lib/remoteHost";
import { connectorRegistry } from "@/entities/query/model/connector";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { useGraphImport } from "@/features/datasets/model/useGraphImport";
import { announceImported } from "@/features/datasets/ui/announceImported";
import { MapOfMathCard } from "@/features/datasets/ui/MapOfMathCard";
import { errorMessage } from "@/shared/lib/errors";
import { Button } from "@/shared/ui";

/** The click-first "Quick start" cards, shared by the empty-scene embed and the ⌘K/`>_` modal. Self-contained: builds, runs, shuffles, and reports its own pending/error state, then calls `onDispatched` so the host yields the surface to the scene immediately. */

interface PathEndpoint {
  qid: string;
  label: string;
}

/**
 * CURATED endpoint pairs for the demo's front door, each MEASURED to sit within
 * two hops of the pathfinder's `DEFAULT_PATH_PREDICATES`.
 *
 * This list used to be 20 loose concepts shuffled and paired at random, which
 * meant the very first thing a visitor clicked was one of 190 unvalidated pairs.
 * Most of them are nowhere near each other in the restricted predicate graph:
 * a live run of "Tokyo -> William Shakespeare" issued 20 SPARQL requests over
 * 5+ minutes (one request alone took 80 s) and never returned, showing a black
 * canvas the whole time. Probing the candidates directly against WDQS found
 * concept-to-concept pairs (volcano/Pacific Ocean, DNA/bacteria, oxygen/DNA,
 * jazz/democracy, Egyptian pyramids/ancient Rome, ...) are consistently far
 * apart, while people connect quickly through shared occupation and citizenship.
 *
 * So every pair below was verified with a 2-hop SPARQL ASK before being added.
 * ADDING A PAIR REQUIRES THE SAME CHECK — an unverified pair silently
 * reintroduces the multi-minute hang this list exists to prevent.
 */
const VERIFIED_PATH_PAIRS: Array<{
  id: string;
  from: PathEndpoint;
  to: PathEndpoint;
}> = [
  {
    id: "lovelace-curie",
    from: { qid: "Q7259", label: "Ada Lovelace" },
    to: { qid: "Q7186", label: "Marie Curie" },
  },
  {
    id: "kahlo-cleopatra",
    from: { qid: "Q5588", label: "Frida Kahlo" },
    to: { qid: "Q635", label: "Cleopatra" },
  },
  {
    id: "mandela-darwin",
    from: { qid: "Q8023", label: "Nelson Mandela" },
    to: { qid: "Q1035", label: "Charles Darwin" },
  },
  {
    id: "confucius-davinci",
    from: { qid: "Q4604", label: "Confucius" },
    to: { qid: "Q762", label: "Leonardo da Vinci" },
  },
  {
    id: "curie-einstein",
    from: { qid: "Q7186", label: "Marie Curie" },
    to: { qid: "Q937", label: "Albert Einstein" },
  },
  {
    id: "davinci-shakespeare",
    from: { qid: "Q762", label: "Leonardo da Vinci" },
    to: { qid: "Q692", label: "William Shakespeare" },
  },
  {
    id: "shakespeare-cleopatra",
    from: { qid: "Q692", label: "William Shakespeare" },
    to: { qid: "Q635", label: "Cleopatra" },
  },
  {
    id: "einstein-darwin",
    from: { qid: "Q937", label: "Albert Einstein" },
    to: { qid: "Q1035", label: "Charles Darwin" },
  },
  {
    id: "tokyo-pacific",
    from: { qid: "Q1490", label: "Tokyo" },
    to: { qid: "Q98", label: "Pacific Ocean" },
  },
];

/**
 * Fisher-Yates. `sort(() => Math.random() - 0.5)` — what this replaced — is not a
 * uniform shuffle: it biases toward the original order, so Shuffle kept showing
 * the same few cards.
 */
const shuffled = <T,>(items: readonly T[]): T[] => {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

interface QuickStartSuggestionsProps {
  sourceId: string;
  /** Called after a card is clicked so the host can dismiss/collapse the surface. */
  onDispatched?: () => void;
  /**
   * Lead with the map of math. The ⌘K pop-up asks for it: the empty Scene's own card, which offers
   * it under its field, is hidden while the pop-up is open. That card leaves it off here, or it shows twice.
   */
  withMapOfMath?: boolean;
  className?: string;
}

export const QuickStartSuggestions = ({
  sourceId,
  onDispatched,
  withMapOfMath = false,
  className,
}: QuickStartSuggestionsProps) => {
  const attachedSources = useSceneDataSourceStore((s) => s.attachedSources);
  const importer = useGraphImport();
  // The pop-up yields to the Scene on press, as a path card does; the jobs pill tells how it goes.
  const mapOfMath = withMapOfMath ? (
    <MapOfMathCard importer={importer} onStart={onDispatched} onOpened={announceImported} className="mb-3" />
  ) : null;
  const [error, setError] = useState<string | null>(null);
  const [pendingSuggestionId, setPendingSuggestionId] = useState<string | null>(null);

  const handleRun = useCallback(
    (commands: QueryCommand[]) => {
      return Promise.all(
        commands.map((cmd) =>
          runQueryCommand(cmd, {
            sourceId: sourceId || undefined,
          }).catch((err) => {
            setError(errorMessage(err, String(err)));
            throw err;
          })
        )
      );
    },
    [sourceId]
  );

  const buildSuggestions = useCallback(() => {
    const sources = Array.from(attachedSources.values());
    if (sources.length === 0) return [];

    const items: Array<{
      id: string;
      title: string;
      description: string;
      pendingDescription: string;
      icon: typeof GitBranch;
      onClick: () => void;
    }> = [];

    // The "path demo" suggestions target the registry's connector declaring the "path" capability (today Wikidata), not a literal check.
    const pathConnectorId = connectorRegistry
      .all()
      .find((def) => def.capabilities.has("path"))?.id;
    const wikidata = sources.find((source) => source.connectorId === pathConnectorId);
    if (wikidata) {
      for (const pair of shuffled(VERIFIED_PATH_PAIRS).slice(0, 4)) {
        const src = pair.from;
        const tgt = pair.to;
        const itemId = `wd-path-${pair.id}`;
        items.push({
          id: itemId,
          title: `${src.label} → ${tgt.label}`,
          description: "How Wikidata links the two",
          pendingDescription: `Asking Wikidata about ${src.label}…`,
          icon: GitBranch,
          onClick: () => {
            setError(null);
            // Resolve the host from this card's own source, so the path runs on Wikidata even when
            // another attached source is the active one.
            const host = remoteHostForSource(
              { sourceId: wikidata.sourceId, sourceName: wikidata.sourceName, connectorId: wikidata.connectorId },
              "path"
            );
            if (!host) {
              setError(`${wikidata.sourceName} cannot run a path query.`);
              return;
            }
            setPendingSuggestionId(itemId);
            handleRun([
              {
                family: "remote",
                proposal: pathProposal(host, {
                  sources: [{ id: src.qid, label: src.label }],
                  targets: [{ id: tgt.qid, label: tgt.label }],
                }),
              },
            ])
              .catch(() => {
                // error already recorded by handleRun
              })
              .finally(() => setPendingSuggestionId(null));
          },
        });
      }
    }

    return items;
  }, [attachedSources, handleRun]);

  const [suggestions, setSuggestions] = useState<ReturnType<typeof buildSuggestions>>([]);
  const [shuffleNonce, setShuffleNonce] = useState(0);

  // Rebuild is keyed on a stable signature (source ids) + shuffle nonce, not on buildSuggestions/attachedSources identity, since a store write returning a fresh Map would drive a setState-in-effect loop.
  const sourcesKey = Array.from(attachedSources.keys()).join("|");
  useEffect(() => {
    setSuggestions(buildSuggestions());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `sourcesKey` stands for the attached sources, whose map is a new object on every store write
  }, [sourcesKey, shuffleNonce]);

  const handleShuffle = useCallback(() => setShuffleNonce((n) => n + 1), []);

  const dispatch = (item: { onClick: () => void }) => {
    // Run first, then yield the surface to the scene so the payoff stays visible while it runs.
    item.onClick();
    onDispatched?.();
  };

  if (attachedSources.size === 0) {
    return (
      <div className={className}>
        {mapOfMath}
        <div className="text-center border-t border-border pt-6">
          <Button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              // Data is added in the Datasets drawer since /sources retired (#177). Its store needs
              // no Router, so this still works in the ⌘K modal, which may render outside one.
              useDatasetsDrawerStore.getState().setOpen(true);
              onDispatched?.();
            }}
            className="gap-2 rounded-xl"
          >
            <Plus className="h-4 w-4" />
            Add data
          </Button>
        </div>
      </div>
    );
  }

  if (suggestions.length === 0) return mapOfMath ? <div className={className}>{mapOfMath}</div> : null;

  return (
    <div className={className}>
      {mapOfMath}
      {error ? (
        <p className="mb-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <div className="mb-2.5 flex items-center justify-between px-1">
        <h3 className="text-caption font-medium text-muted-foreground">Paths through Wikidata</h3>
        <button
          type="button"
          onMouseDown={(e) => {
            e.preventDefault();
            handleShuffle();
          }}
          className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-caption text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Shuffle className="h-3 w-3" aria-hidden="true" />
          Other paths
        </button>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {suggestions.slice(0, 4).map((s) => {
          const Icon = s.icon;
          const isPending = pendingSuggestionId === s.id;
          const anyPending = pendingSuggestionId !== null;
          return (
            <button
              key={s.id}
              type="button"
              disabled={anyPending}
              aria-busy={isPending}
              onMouseDown={(e) => {
                e.preventDefault();
                dispatch(s);
              }}
              className="group flex items-start gap-3 rounded-xl border border-border px-3 py-2.5 text-left transition-colors hover:border-foreground/25 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-border disabled:hover:bg-transparent"
            >
              <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center text-muted-foreground transition-colors group-hover:text-foreground">
                {isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0">
                <span className="block text-xs font-semibold text-foreground">
                  {s.title}
                </span>
                <span className="mt-0.5 block text-caption leading-normal text-muted-foreground">
                  {isPending ? s.pendingDescription : s.description}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
