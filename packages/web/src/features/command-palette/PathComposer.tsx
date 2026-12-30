import { ArrowRight, GitBranch, Globe } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { PathSeed, PathSeedEndpoint } from "./commandPaletteStore";
import {
  ConfirmTray,
  EntityPillRow,
  useDraftConfirm,
  useEntitySet,
  type ConfirmPill,
} from "./pathComposerKit";
import {
  CandidateRow,
  KeywordChip,
  SlotFooter,
  SlotShell,
  type ConnectorSearch,
  type EntityPick,
  type LocalEntity,
} from "./slotComposerKit";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { pathCommandForEnds } from "@/entities/query/command/text/pathVerb";
import { remoteHostSources, resolveRemoteHost, type RemoteHost } from "@/entities/query/lib/remoteHost";
import type { ConnectorId } from "@/entities/query/model/connector";
import type { PathSource } from "@/entities/query/model/derivedQuery";
import { useIsPhone } from "@/shared/hooks/useIsPhone";
import { errorMessage } from "@/shared/lib/errors";
import { CommandList } from "@/shared/ui";

// Re-export types that consumers may have imported from here previously.
export type { EntityPick, LocalEntity };

/** A resolved (object) seed → an EntityPick to pre-populate a set. */
const seedToPick = (seed: PathSeedEndpoint | undefined): EntityPick | null =>
  seed && typeof seed === "object"
    ? { id: seed.id, label: seed.label, origin: "graph" }
    : null;

/** A bare-string seed → an initial draft for the input; a resolved object → "". */
const seedToDraft = (seed: PathSeedEndpoint | undefined): string =>
  typeof seed === "string" ? seed : "";

const originIcon = (origin: EntityPick["origin"]) =>
  origin === "graph" ? (
    <GitBranch className="h-3 w-3 text-muted-foreground" />
  ) : (
    <Globe className="h-3 w-3 text-muted-foreground" />
  );

const candidateOriginIcon = (origin: EntityPick["origin"]) =>
  origin === "graph" ? (
    <GitBranch className="h-3.5 w-3.5 text-muted-foreground" />
  ) : (
    <Globe className="h-3.5 w-3.5 text-foreground" />
  );

interface PathDraft {
  from: EntityPick[];
  to: EntityPick[];
  intent: string;
}

/**
 * The draft as a command, by the one path rule (#262, `pathCommandForEnds`): every end drawn and a
 * route among what is drawn → the Scene path; else the bound source finds it and brings in only
 * the route's nodes.
 */
const synthesizePathCommand = (
  draft: PathDraft,
  sceneRoute: ((path: PathSource) => boolean) | undefined,
  host: RemoteHost | null
): { command: QueryCommand; pills: ConfirmPill[]; where: "scene" | "source" } | null => {
  const { from, to, intent } = draft;
  const chosen = pathCommandForEnds({ from, to, intent }, sceneRoute ? { sceneRoute } : {}, host);
  if (!chosen) return null;

  const pills: ConfirmPill[] = [
    ...from.map((p) => ({
      id: p.id,
      label: p.label,
      group: "from",
      icon: originIcon(p.origin),
    })),
    ...to.map((p) => ({
      id: p.id,
      label: p.label,
      group: "to",
      icon: originIcon(p.origin),
    })),
  ];

  return { ...chosen, pills };
};

/** The candidates in their two labelled groups (#262): what is drawn first, then the bound source's hits. */
export const groupPathCandidates = (
  candidates: readonly EntityPick[],
  sourceName: string
): Array<{ heading: string; picks: Array<{ pick: EntityPick; index: number }> }> => {
  const indexed = candidates.map((pick, index) => ({ pick, index }));
  return [
    { heading: "In the Scene", picks: indexed.filter(({ pick }) => pick.origin === "graph") },
    { heading: `In ${sourceName}`, picks: indexed.filter(({ pick }) => pick.origin === "connector") },
  ].filter((group) => group.picks.length > 0);
};

type ActiveSide = "from" | "to" | "intent";

/** Adds `pick` to `picks` unless an endpoint with its id is already there (the set's own dedup rule). */
const withPick = (picks: EntityPick[], pick: EntityPick): EntityPick[] =>
  picks.some((p) => p.id === pick.id) ? picks : [...picks, pick];

/** One start and one target: nothing to prune, so the path runs straight away (#77). */
/** The strip's line under the list. A phone has no keys; there a tap on a name is the pick (ticket 087). */
const pathHint = (onTarget: boolean, keys: boolean): string => {
  if (!keys) return onTarget ? "Tap a name to find the path" : "Tap a name to set the start";
  return onTarget
    ? "Enter to find the path, Tab to add a focus phrase, Shift+Enter to add another target"
    : "Enter to go to the target, Shift+Enter to add another start";
};

const isSinglePath = (draft: PathDraft): boolean =>
  draft.from.length === 1 && draft.to.length === 1;

/**
 * Piecewise `path <entities…> → <entities…>` builder: each resolved entity becomes a removable pill. Seeding: an object seed populates the first pill, a string seed becomes the initial draft.
 *
 * Keys (#77, audit F18: "A, Enter, B, Enter" used to put both names in From): Enter on a
 * start sets it and moves on to the target; Enter on the target runs the path. Shift+Enter
 * (or a comma) pins another endpoint on the same side, for a many-ended search. A one-to-one
 * path runs straight away; a many-ended one opens the prunable confirm tray first, since that
 * is the case with something to prune.
 */
export const PathComposer = ({
  sourceId,
  sourceName,
  connectorId,
  localEntities,
  connectorSearch,
  sceneRoute,
  seed,
  onExit,
  onClose,
}: {
  sourceId: string;
  /** The bound source's name, for the "In <source>" group and the progress line. */
  sourceName?: string;
  connectorId: ConnectorId | undefined;
  localEntities: LocalEntity[];
  /** The bound source's search, scoped to that source alone (a file searches only its own Dataset). */
  connectorSearch: ConnectorSearch | undefined;
  /** Whether the Scene draws a route for a path; absent trusts the Scene (`QueryTextContext.sceneRoute`). */
  sceneRoute?: (path: PathSource) => boolean;
  /** A string element seeds a slot's search draft (free-typed `X to Y`); an object element ({id,label}) seeds an already-resolved endpoint that locks immediately as a chip. */
  seed?: PathSeed;
  onExit: () => void;
  onClose: () => void;
}) => {
  const fromSet = useEntitySet(localEntities, connectorSearch);
  const toSet = useEntitySet(localEntities, connectorSearch);
  const keys = !useIsPhone();
  const [intent, setIntent] = useState("");
  const [activeSide, setActiveSide] = useState<ActiveSide>("from");

  const fromInputRef = useRef<HTMLInputElement>(null);
  const toInputRef = useRef<HTMLInputElement>(null);
  const intentInputRef = useRef<HTMLInputElement>(null);

  // Apply seed on first render only.
  const seededRef = useRef(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one-time seed guarded by seededRef; deps intentionally omitted so re-renders never re-seed.
  useEffect(() => {
    if (seededRef.current || !seed) return;
    seededRef.current = true;

    const fromPick = seedToPick(seed[0]);
    const fromDraft = seedToDraft(seed[0]);
    const toPick = seedToPick(seed[1]);
    const toDraft = seedToDraft(seed[1]);

    if (fromPick) { fromSet.setPicks([fromPick]); }
    else if (fromDraft) { fromSet.setDraft(fromDraft); }

    if (toPick) { toSet.setPicks([toPick]); }
    else if (toDraft) { toSet.setDraft(toDraft); }

    // Focus the first un-resolved side.
    if (!fromPick) setActiveSide("from");
    else if (!toPick) setActiveSide("to");
  });  

  // Focus the active input whenever activeSide changes.
  useEffect(() => {
    if (activeSide === "from") fromInputRef.current?.focus();
    else if (activeSide === "to") toInputRef.current?.focus();
    else intentInputRef.current?.focus();
  }, [activeSide]);

  const activeSet = activeSide === "from" ? fromSet : activeSide === "to" ? toSet : null;
  const candidates = activeSet?.candidates ?? [];
  const loading = fromSet.loading || toSet.loading;

  // The bound source: the palette's own source when it finds paths, never another file's.
  const host = useMemo(
    () =>
      connectorId
        ? resolveRemoteHost(remoteHostSources(), "path", { activeSourceId: sourceId, connectorId })
        : null,
    [sourceId, connectorId]
  );
  const boundName = sourceName || host?.sourceName || "the source";
  // The progress line: which source is searching for the route now, or why it stopped.
  const [running, setRunning] = useState<{ phase: "searching" | "failed"; text: string } | null>(null);

  const synthesize = useCallback(
    (draft: PathDraft) => synthesizePathCommand(draft, sceneRoute, host),
    [sceneRoute, host]
  );

  const draftConfirm = useDraftConfirm<PathDraft, QueryCommand>(synthesize);

  const currentDraft = useMemo(
    (): PathDraft => ({
      from: fromSet.picks,
      to: toSet.picks,
      intent,
    }),
    [fromSet.picks, toSet.picks, intent]
  );

  const ready = fromSet.picks.length > 0 && toSet.picks.length > 0;

  /** One-to-one runs now (and closes, like every palette run); many-ended goes to review. */
  const runOrReview = useCallback(
    (draft: PathDraft) => {
      if (draft.from.length === 0) {
        setActiveSide("from");
        return;
      }
      if (!isSinglePath(draft)) {
        draftConfirm.commit(draft);
        return;
      }
      const result = synthesize(draft);
      if (!result) return;
      if (result.where === "scene") {
        void runQueryCommand(result.command, { sourceId });
        onClose();
        return;
      }
      // The source searches: say so until the route is in, then close; a miss stays to be read.
      const names = (picks: EntityPick[]) => picks.map((p) => p.label).join(", ");
      setRunning({
        phase: "searching",
        text: `Searching ${boundName} for a route from ${names(draft.from)} to ${names(draft.to)}…`,
      });
      runQueryCommand(result.command, { sourceId }).then(
        () => {
          setRunning(null);
          onClose();
        },
        (error: unknown) => setRunning({ phase: "failed", text: errorMessage(error, "No path found.") })
      );
    },
    [draftConfirm, synthesize, sourceId, onClose, boundName]
  );

  const tryCommit = useCallback(() => {
    runOrReview(currentDraft);
  }, [runOrReview, currentDraft]);

  /** A start was pinned: Enter moves on to the target, Shift+Enter (or Tab) stays for another start. */
  const handleFromPicked = (_pick: EntityPick, { key, shiftKey }: { key: string; shiftKey: boolean }) => {
    if (key === "Enter" && !shiftKey) setActiveSide("to");
  };

  /**
   * A target was pinned: Enter runs the path with it; Tab moves on to the optional focus
   * phrase (review M3: it used to take Shift+Enter then Tab, unannounced); Shift+Enter stays
   * for another target.
   */
  const handleToPicked = (pick: EntityPick, { key, shiftKey }: { key: string; shiftKey: boolean }) => {
    if (key === "Tab" && !shiftKey) {
      setActiveSide("intent");
      return;
    }
    if (key !== "Enter" || shiftKey) return;
    // `toSet.picks` doesn't include `pick` until the next render, so the draft is built here.
    runOrReview({ ...currentDraft, to: withPick(toSet.picks, pick) });
  };

  const handleFromKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && fromSet.draft.trim().length === 0) {
      event.preventDefault();
      if (fromSet.picks.length > 0) {
        setActiveSide("to");
      }
      return;
    }
    if (event.key === "Backspace" && fromSet.draft.length === 0 && fromSet.picks.length === 0) {
      event.preventDefault();
      onExit();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onExit();
    }
  };

  const handleToKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && toSet.draft.trim().length === 0) {
      event.preventDefault();
      if (ready) {
        tryCommit();
      }
      return;
    }
    if (event.key === "Backspace" && toSet.draft.length === 0 && toSet.picks.length === 0) {
      event.preventDefault();
      setActiveSide("from");
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onExit();
    }
  };

  const handleIntentKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (ready) tryCommit();
      return;
    }
    if (event.key === "Backspace" && intent.length === 0) {
      event.preventDefault();
      setActiveSide("to");
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onExit();
    }
  };

  /** Re-derives a PathDraft from surviving pills so the command is never stale after a prune. */
  const reduceDraft = useCallback(
    (surviving: ConfirmPill[]): PathDraft => {
      // Each surviving pill keeps the origin it was picked with, so the one path rule still reads it.
      const kept = (group: "from" | "to", picks: EntityPick[]) =>
        surviving
          .filter((p) => p.group === group)
          .map<EntityPick>((p) => picks.find((pick) => pick.id === p.id) ?? { id: p.id, label: p.label, origin: "graph" });
      return { from: kept("from", fromSet.picks), to: kept("to", toSet.picks), intent };
    },
    [intent, fromSet.picks, toSet.picks]
  );

  const handleRemovePill = useCallback(
    (id: string, group: string) => {
      draftConfirm.removePill(id, group, reduceDraft);
    },
    [draftConfirm, reduceDraft]
  );

  const handleConfirm = useCallback(() => {
    void draftConfirm.confirm(
      (cmd) => runQueryCommand(cmd, { sourceId }),
      onClose
    );
  }, [draftConfirm, sourceId, onClose]);

  if (draftConfirm.stage === "confirm" && draftConfirm.pending) {
    return (
      <ConfirmTray
        pills={draftConfirm.pending.pills}
        onRemovePill={handleRemovePill}
        onConfirm={handleConfirm}
        onCancel={draftConfirm.cancel}
        confirming={draftConfirm.confirming}
        mode={intent.trim() ? "beam" : undefined}
      />
    );
  }

  return (
    <>
      <SlotShell loading={loading}>
        <KeywordChip label="path" />

        <EntityPillRow
          set={fromSet}
          pickIcon={originIcon}
          placeholder="From entity…"
          active={activeSide === "from"}
          onFocus={() => setActiveSide("from")}
          inputRef={fromInputRef}
          onKeyDown={handleFromKeyDown}
          onPicked={handleFromPicked}
        />

        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />

        <EntityPillRow
          set={toSet}
          pickIcon={originIcon}
          placeholder="To entity…"
          active={activeSide === "to"}
          onFocus={() => setActiveSide("to")}
          inputRef={toInputRef}
          onKeyDown={handleToKeyDown}
          onPicked={handleToPicked}
        />

        {/* Optional intent input, visible once both sides have at least one pick */}
        {ready && (
          <input
            ref={intentInputRef}
            value={intent}
            onChange={(e) => setIntent(e.target.value)}
            onFocus={() => setActiveSide("intent")}
            onKeyDown={handleIntentKeyDown}
            placeholder="Optional focus phrase"
            className={`${
              activeSide === "intent" ? "" : "opacity-50"
            } min-w-[140px] flex-1 bg-transparent font-mono text-sm text-foreground placeholder:text-muted-foreground focus:outline-none`}
          />
        )}
      </SlotShell>

      <CommandList className="border-t border-border pr-1 [&::-webkit-scrollbar]:hidden">
        {groupPathCandidates(candidates, boundName).map((group) => (
          <div key={group.heading} role="presentation">
            <div className="px-3 pb-1 pt-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              {group.heading}
            </div>
            {group.picks.map(({ pick, index }) => {
              const navHighlight =
                activeSide === "from"
                  ? fromSet.nav.highlight
                  : activeSide === "to"
                  ? toSet.nav.highlight
                  : -1;
              return (
                <CandidateRow
                  key={pick.id}
                  selected={index === navHighlight}
                  onHover={() => {
                    if (activeSide === "from") fromSet.nav.setHighlight(index);
                    else if (activeSide === "to") toSet.nav.setHighlight(index);
                  }}
                  // A click is the same pick as Enter: a start moves on to the target, a target
                  // runs the path.
                  onSelect={() => {
                    if (activeSide === "from") {
                      fromSet.addPick(pick);
                      setActiveSide("to");
                    } else if (activeSide === "to") {
                      toSet.addPick(pick);
                      runOrReview({ ...currentDraft, to: withPick(toSet.picks, pick) });
                    }
                  }}
                  icon={candidateOriginIcon(pick.origin)}
                  label={pick.label}
                  detail={pick.description}
                  trailing={pick.origin === "graph" ? "drawn" : pick.id}
                />
              );
            })}
          </div>
        ))}
        {candidates.length === 0 &&
          activeSet !== null &&
          activeSet.draft.trim().length > 0 &&
          !loading && (
            <div className="px-4 py-6 text-center text-xs text-muted-foreground">
              No entities match &quot;{activeSet.draft.trim()}&quot;.
            </div>
          )}
        {candidates.length === 0 &&
          activeSet !== null &&
          activeSet.draft.trim().length === 0 && (
            <div className="px-4 py-6 text-center text-xs text-muted-foreground">
              Type a name for the {activeSide === "from" ? "start" : "target"}
              {keys && activeSet.picks.length > 0 ? ", or press Enter to continue" : ""}.
            </div>
          )}
      </CommandList>

      {(running || loading) && (
        <div
          role="status"
          aria-live="polite"
          className={`border-t border-border px-3 py-1.5 text-[11px] ${
            running?.phase === "failed" ? "text-signal" : "text-muted-foreground"
          }`}
        >
          {running ? running.text : `Searching ${boundName}…`}
        </div>
      )}

      <SlotFooter
        right={
          ready ? (
            <button
              type="button"
              onClick={tryCommit}
              className="rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1 font-mono text-[10px] text-foreground transition hover:bg-primary/20"
            >
              {keys && "↵ "}
              {isSinglePath(currentDraft)
                ? intent.trim()
                  ? "Find semantic path"
                  : "Find path"
                : intent.trim()
                  ? "Review semantic path"
                  : "Review path"}
            </button>
          ) : (
            <span className="text-[11px] text-muted-foreground">
              {pathHint(activeSide === "to" && fromSet.picks.length > 0, keys)}
            </span>
          )
        }
      />
    </>
  );
};
