import { useEffect, useMemo, useRef, useState } from "react";

import { MIN_SEARCH_CHARS } from "./entitySearchTerm";
import { prepareEntityRows } from "./oneEnterLookup";

import type { CommandCandidate } from "@/entities/query/command/text";
import { connectorRegistry } from "@/entities/query/model/connector";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { isEmbedded } from "@/shared/host/currentHost";

/**
 * In the plugin, typed words stay in the vault. Its Scene has the Wikidata source like every
 * Scene, but the palette neither searches it nor parses a phrase against it while someone types
 * (the store listing promises that other services are contacted only when asked). One row at the
 * end of a plain search asks Wikidata, once, when it is picked. The web app is unchanged.
 */
const WEB_CONNECTOR_ID = "wikidata";

export const WEB_ROW_ID = "web-search:ask";

export const isWebRow = (candidate: { id: string }): boolean => candidate.id === WEB_ROW_ID;

/** The sources typing may reach: in the plugin, all but Wikidata. */
export const typingSources = <S extends { connectorId?: string }>(sources: readonly S[]): S[] =>
  isEmbedded() ? sources.filter((source) => source.connectorId !== WEB_CONNECTOR_ID) : [...sources];

/**
 * The source the palette searches as the person types. In the plugin, never Wikidata: the first
 * other one (the vault) takes its place, and with none yet nothing is searched.
 */
export const useTypingSourceId = (sourceId: string): string => {
  const attached = useSceneDataSourceStore((s) => s.attachedSources);
  if (!isEmbedded()) return sourceId;
  const all = [...attached.values()];
  const bound = attached.get(sourceId);
  if (bound && typingSources([bound]).length > 0) return sourceId;
  return typingSources(all)[0]?.sourceId ?? "";
};

/**
 * In the plugin, one row per thing brought in: the vault's search and the vault's own `find` row
 * name the same note, and the first (the search's) stays.
 */
export const onePerLookup = (rows: CommandCandidate[]): CommandCandidate[] => {
  if (!isEmbedded()) return rows;
  const seen = new Set<string>();
  return rows.filter((row) => {
    const command = row.commands[0];
    if (command?.family !== "remote") return true;
    const { sourceId, operation } = command.proposal.plan;
    if (operation.kind !== "lookup") return true;
    const key = `${sourceId}\n${operation.entity.id}`;
    return !seen.has(key) && Boolean(seen.add(key));
  });
};

/** A row that only says something, or (`pick`) asks. Never the default: a bare Enter leaves it. */
const noteRow = (id: string, label: string, disabled: boolean): CommandCandidate => ({
  id,
  label,
  group: "Structural",
  confidence: 0,
  program: { sourceText: "", statements: [] },
  commands: [],
  diagnostics: [],
  chips: [],
  disabled,
  resolution: "fuzzy",
});

/** What became of a picked search; `rows` only once it is done. */
interface Answer {
  term: string;
  state: "searching" | "failed" | "done";
  rows?: CommandCandidate[];
}

/**
 * The rows the palette ends a plain search with in the plugin: first "Search Wikidata for …",
 * and once that is picked, what Wikidata answered for those words. Other words bring the
 * question back. `ask` is the only call out.
 */
export const useWebSearch = ({ term, offered }: { term: string; offered: boolean }) => {
  const attached = useSceneDataSourceStore((s) => s.attachedSources);
  const source = [...attached.values()].find((one) => one.connectorId === WEB_CONNECTOR_ID);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const show = isEmbedded() && offered && source !== undefined && term.length >= MIN_SEARCH_CHARS;
  const current = answer?.term === term ? answer : null;

  const rows = useMemo((): CommandCandidate[] => {
    if (!show) return [];
    if (!current) return [noteRow(WEB_ROW_ID, `Search Wikidata for “${term}”`, false)];
    if (current.state === "searching") return [noteRow("web-search:searching", "Searching Wikidata…", true)];
    if (current.state === "failed") return [noteRow("web-search:failed", "Wikidata could not be reached", true)];
    // Run on one Enter like any search hit; no source to pin against, as the phrase parser never sees Wikidata.
    return current.rows?.length
      ? prepareEntityRows(current.rows, { mode: "run", lookupHostSourceId: undefined })
      : [noteRow("web-search:none", `Nothing on Wikidata for “${term}”`, true)];
  }, [show, current, term]);

  const ask = async () => {
    const search = connectorRegistry.get(WEB_CONNECTOR_ID)?.searchEntities;
    if (!search || !source) return;
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    setAnswer({ term, state: "searching" });
    try {
      const found = await search({
        query: term,
        signal: controller.signal,
        source: { sourceId: source.sourceId, sourceName: source.sourceName },
      });
      if (!controller.signal.aborted) setAnswer({ term, state: "done", rows: found });
    } catch {
      if (!controller.signal.aborted) setAnswer({ term, state: "failed" });
    }
  };

  return { rows, ask };
};
