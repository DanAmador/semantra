import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { LIBRARY_COPY } from "./libraryCopy";

import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import type { CommandCandidate } from "@/entities/query/command/text";
import { connectorRegistry, type ConnectorId } from "@/entities/query/model/connector";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import { lowerPanels } from "@/features/scene/dock/panelCommands";
import { Button } from "@/shared/ui/primitives/button";
import { Input } from "@/shared/ui/primitives/input";

/** What the search under the field has to say. */
type Found =
  | { state: "idle" }
  | { state: "searching" }
  | { state: "matches"; term: string; matches: readonly CommandCandidate[] }
  | { state: "says"; message: string; alert: boolean };

/**
 * A Connector that takes a search (#195): it searches that Connector's own Dataset in the Scene,
 * whatever Dataset the command palette is on. The words go to the entry's code connector
 * (`searchEntities`), bound to the first Dataset in the Scene that goes through it, and its matches
 * are listed under the field; picking one runs the Query the match carries, against that same
 * Dataset, and closes the drawer so what was fetched is not under it.
 *
 * It searches nothing else. With no Dataset of this Connector in the Scene the field is off and the
 * pane says so, and a search that does not come back says the Connector could not be reached.
 */
export const EntrySearch = ({
  name,
  connectorId,
  example,
}: {
  name: string;
  /** The code connector the entry fetches through. */
  connectorId: ConnectorId;
  example?: string;
}) => {
  const [term, setTerm] = useState("");
  const [found, setFound] = useState<Found>({ state: "idle" });
  // The first Dataset in the Scene that goes through this Connector: what a match is fetched into.
  const host = useSceneDataSourceStore((state) =>
    [...state.attachedSources.values()].find((source) => source.connectorId === connectorId),
  );
  const search = connectorRegistry.get(connectorId)?.searchEntities;
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const says = (message: string, alert = false) => setFound({ state: "says", message, alert });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const words = term.trim();
    if (!host || !search || words === "") return;
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    setFound({ state: "searching" });
    try {
      const matches = await search({
        query: words,
        signal: controller.signal,
        source: { sourceId: host.sourceId, sourceName: host.sourceName },
      });
      if (controller.signal.aborted) return;
      const runnable = matches.filter((match) => !match.disabled && match.commands.length > 0);
      if (runnable.length > 0) setFound({ state: "matches", term: words, matches: runnable });
      // A code connector searches from a few letters on, and answers a shorter term with nothing.
      else says(fillMessage(words.length < 3 ? LIBRARY_COPY.searchShort : LIBRARY_COPY.searchNone, { name, term: words }));
    } catch {
      if (!controller.signal.aborted) says(fillMessage(LIBRARY_COPY.searchUnreachable, { name }), true);
    }
  };

  const fetchMatch = async (match: CommandCandidate) => {
    if (!host) return;
    try {
      await Promise.all(match.commands.map((command) => runQueryCommand(command, { sourceId: host.sourceId })));
      // On a phone the sheet gets out of the way of what was fetched; a docked Panel stays (R12).
      lowerPanels();
    } catch {
      says(fillMessage(LIBRARY_COPY.searchFetchFailed, { name, match: match.label }), true);
    }
  };

  const label = fillMessage(LIBRARY_COPY.searchLabel, { name });
  const usable = Boolean(host && search);
  return (
    <div data-entry-search="" className="flex flex-col gap-2">
      <form onSubmit={(event) => void submit(event)} className="flex gap-1.5">
        <Input
          aria-label={label}
          value={term}
          disabled={!usable}
          onChange={(event) => setTerm(event.target.value)}
          placeholder={example ? fillMessage(LIBRARY_COPY.searchPlaceholder, { name, example }) : label}
          className="h-9 min-w-0 flex-1 bg-card text-sm max-sm:h-10"
        />
        <Button type="submit" disabled={!usable || found.state === "searching"} className="h-9 shrink-0 max-sm:h-10">
          {LIBRARY_COPY.search}
        </Button>
      </form>
      {!usable ? (
        <p data-entry-search-off="" className="text-caption leading-snug text-muted-foreground">
          {fillMessage(LIBRARY_COPY.searchNotInScene, { name })}
        </p>
      ) : found.state === "searching" ? (
        <p role="status" className="flex items-center gap-1.5 text-caption leading-snug text-muted-foreground">
          <Loader2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 animate-spin" />
          {fillMessage(LIBRARY_COPY.searching, { name })}
        </p>
      ) : found.state === "says" ? (
        <p
          role={found.alert ? "alert" : "status"}
          data-entry-search-says=""
          className={found.alert ? "text-caption leading-snug text-destructive" : "text-caption leading-snug text-muted-foreground"}
        >
          {found.message}
        </p>
      ) : found.state === "matches" ? (
        <ul
          aria-label={fillMessage(LIBRARY_COPY.searchMatches, { name })}
          data-entry-search-matches=""
          className="flex max-h-44 flex-col gap-0.5 overflow-y-auto overscroll-contain"
        >
          {found.matches.map((match) => (
            <li key={match.id}>
              <button
                type="button"
                title={fillMessage(LIBRARY_COPY.searchFetch, { match: match.label })}
                onClick={() => void fetchMatch(match)}
                className="flex w-full min-w-0 flex-col rounded-[7px] px-2 py-1 text-left hover:bg-primary/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:py-2"
              >
                <span className="truncate text-sm font-medium text-foreground">{match.label}</span>
                {match.hint ? <span className="truncate text-xs text-muted-foreground">{match.hint}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
};
