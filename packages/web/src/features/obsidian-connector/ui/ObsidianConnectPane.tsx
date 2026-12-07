import { Loader2 } from "lucide-react";
import { useMemo, useRef, useState, type ChangeEvent } from "react";
import { toast } from "sonner";

import { embeddingWords, leftOutWords, OBSIDIAN_COPY } from "../obsidianCopy";
import { isObsidianDataset, readVaultBundle } from "../obsidianDataset";
import { pickVault, readPickedFiles, vaultPickingSupported } from "../vaultDirectory";
import {
  bringInVault,
  refreshVault,
  VaultHasNoNotes,
  VaultUnreachable,
  type VaultRefresh,
  type VaultSource,
  type VaultSynced,
} from "../vaultSync";

import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import type { ConnectPaneProps } from "@/features/connectors/connectPanes";
import { fillMessage, fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import { PANE_SUBHEAD } from "@/features/datasets/drawer/PaneFrame";
import { Button } from "@/shared/ui/primitives/button";

const SAYS = "text-[12.5px] leading-snug text-muted-foreground";
const PROBLEM = "text-[12.5px] leading-snug text-destructive";

/**
 * `webkitdirectory` makes a file input pick a folder, the one way to read a vault where there is no
 * `showDirectoryPicker` (Safari, Firefox). It is not in React's input attributes, so it is spread
 * on: a JSX spread is not checked for unknown keys, and React 18 passes an unknown attribute with a
 * string value through to the DOM as written. An empty string is the attribute present; `true`
 * would be refused with a warning, since React does not know it is a boolean attribute.
 */
const FOLDER_INPUT = { webkitdirectory: "" } as const;

/** A line that something is under way, read out as it changes. */
const Working = ({ words }: { words: string }) => (
  <p role="status" data-obsidian-working="" className={`flex items-center gap-1.5 ${SAYS}`}>
    <Loader2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 animate-spin" />
    {words}
  </p>
);

/** The vault's own name, as the words use it, else the Dataset's name. */
const vaultName = (datasetId: string, fallback: string): string => readVaultBundle(datasetId)?.vault.name ?? fallback;

/** A vault Dataset of this session that a run is for: its id, and the vault's name for the words. */
interface VaultTarget {
  datasetId: string;
  name: string;
}

/**
 * What a run is: a bring-in from the top button (never for a Dataset), a Refresh of a Dataset, or a
 * pick FOR a Dataset ("Pick the vault again"), which reads the chosen folder into it in place.
 */
type RunKind = "bring-in" | "refresh" | "pick-into";

/**
 * What the last run left in the pane, until the next one starts. A success is also toasted; these
 * are the details a toast is too short for. `pickInto` offers "Pick the vault again" for that
 * Dataset beside a run that could not read its folder (the spec's section 9: a moved vault
 * "offers to pick again"), and that pick refreshes it.
 */
type Outcome =
  | { kind: "found"; synced: VaultSynced }
  | { kind: "problem"; lines: string[]; pickInto: VaultTarget | null }
  /** Something for the person to do, not a failure: said as a status, in the normal colour. */
  | { kind: "instruction"; line: string };


/**
 * A failure in words. A folder picked a moment ago (a bring-in, or a pick for a Dataset) that
 * cannot be listed is worded here, since `VaultUnreachable`'s own "may have been moved or deleted"
 * would read oddly for it; a Refresh keeps that message, which is exactly its case. For a Dataset,
 * both of `vaultSync`'s errors are "pick it again" cases (an emptied or moved folder may still list
 * but hold nothing): the Dataset was not touched, which is said, and the pick for it is offered.
 * Any other failure of a run for a Dataset says it could not be REFRESHED, not read (the read may
 * have worked and the import failed), and that the Dataset is as it was.
 */
const problemOf = (error: unknown, kind: RunKind, target: VaultTarget | null): Outcome => {
  if (error instanceof VaultHasNoNotes || error instanceof VaultUnreachable) {
    const said =
      error instanceof VaultUnreachable && kind !== "refresh"
        ? fillMessage(OBSIDIAN_COPY.pickedUnreadable, { name: error.vault || OBSIDIAN_COPY.thatFolder })
        : error.message;
    return target
      ? { kind: "problem", lines: [said, fillMessage(OBSIDIAN_COPY.stays, { name: target.name })], pickInto: target }
      : { kind: "problem", lines: [said], pickInto: null };
  }
  const reason = error instanceof Error ? error.message.trim() : "";
  if (target) {
    const said = reason ? fillMessage(OBSIDIAN_COPY.refreshFailedBecause, { reason }) : OBSIDIAN_COPY.refreshFailed;
    return { kind: "problem", lines: [said, fillMessage(OBSIDIAN_COPY.staysAsItWas, { name: target.name })], pickInto: null };
  }
  return {
    kind: "problem",
    lines: [reason ? fillMessage(OBSIDIAN_COPY.failedBecause, { reason }) : OBSIDIAN_COPY.failed],
    pickInto: null,
  };
};

/** The person closing the folder picker: nothing happened, so nothing is said. */
const isCancel = (error: unknown): boolean => error instanceof DOMException && error.name === "AbortError";

/**
 * The pane's runs, one at a time. `working` is set while anything runs, the picker included, so
 * every button is disabled; its `words` are null while the picker is open, since nothing is read
 * until a folder is chosen.
 *
 * `run` calls its job before it awaits anything. That matters for Refresh: the click is the user
 * gesture `ensureVaultPermission` needs to ask for the folder again. Chrome's transient user
 * activation is time-windowed, not tied to the call stack, so the re-grant still works after
 * `refreshVault`'s own short awaits before `requestPermission` (an IndexedDB read of the handle,
 * then `queryPermission`); keep the work before it that short, and never add a slow one.
 */
const useVaultRuns = () => {
  const [working, setWorking] = useState<{ words: string | null } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const begin = (words: string | null) => {
    setWorking({ words });
    setOutcome(null);
  };

  const run = async (
    kind: RunKind,
    target: VaultTarget | null,
    job: (onProgress: (done: number, total: number) => void) => Promise<VaultRefresh>,
  ) => {
    begin(target ? fillMessage(OBSIDIAN_COPY.readingAgain, { name: target.name }) : OBSIDIAN_COPY.reading);
    try {
      const result = await job((done, total) => setWorking({ words: embeddingWords(done, total) }));
      if (result.kind === "needs-pick") {
        const line = fillMessage(OBSIDIAN_COPY.notRemembered, { name: target?.name ?? "" });
        setOutcome({ kind: "problem", lines: [line], pickInto: target });
      } else if (result.kind === "needs-permission") {
        setOutcome({ kind: "instruction", line: fillMessage(OBSIDIAN_COPY.needsPermission, { name: target?.name ?? "" }) });
      } else {
        // A run for a Dataset, Refresh or pick, refreshed it; only the top button brings one in.
        const done = kind === "bring-in" ? OBSIDIAN_COPY.broughtIn : OBSIDIAN_COPY.refreshed;
        toast.success(fillMessage(done, { name: result.name }));
        setOutcome({ kind: "found", synced: result });
      }
    } catch (error) {
      setOutcome(problemOf(error, kind, target));
    } finally {
      setWorking(null);
    }
  };

  const fail = (error: unknown, target: VaultTarget | null) =>
    setOutcome(problemOf(error, target ? "pick-into" : "bring-in", target));

  return { working, outcome, begin, run, idle: () => setWorking(null), fail };
};

/**
 * What a finished run found, and anything about it worth knowing (`leftOutWords`, which a dropped
 * folder's note says too): what could not be read, what the cap or the `.gitignore` left out, and
 * what a failed keep lost.
 */
const Found = ({ synced }: { synced: VaultSynced }) => {
  const files = synced.files ?? 0;
  const said = leftOutWords(synced);
  return (
    <div data-obsidian-found="" className="flex flex-col gap-1">
      <p className="text-[12.5px] leading-snug text-foreground">
        {synced.notes === 0 && files > 0
          ? fillMessage(OBSIDIAN_COPY.foundOnlyFiles, {
              name: synced.name,
              files: fillPlural(OBSIDIAN_COPY.files, files),
            })
          : fillMessage(files > 0 ? OBSIDIAN_COPY.foundWithFiles : OBSIDIAN_COPY.found, {
              name: synced.name,
              notes: fillPlural(OBSIDIAN_COPY.notes, synced.notes),
              links: fillPlural(OBSIDIAN_COPY.links, synced.links),
              files: fillPlural(OBSIDIAN_COPY.files, files),
            })}
      </p>
      {/* No notes, nothing to work the meaning of out: not a failure to report. */}
      {synced.meaning || synced.notes === 0 ? null : <p className={SAYS}>{OBSIDIAN_COPY.noMeaning}</p>}
      {said.unreadable ? (
        <p data-obsidian-unreadable="" className={`break-words ${SAYS}`}>
          {said.unreadable}
        </p>
      ) : null}
      {said.cut ? (
        <p data-obsidian-cut="" className={SAYS}>
          {said.cut}
        </p>
      ) : null}
      {said.ignored ? (
        <p data-obsidian-ignored="" className={SAYS}>
          {said.ignored}
        </p>
      ) : null}
      {said.kept ? <p className={SAYS}>{said.kept}</p> : null}
    </div>
  );
};

/**
 * The Obsidian Datasets of this session. Where a folder can be kept, each is refreshed through it;
 * where it cannot (Safari, Firefox), each offers the pick for it instead, which reads the chosen
 * folder into that Dataset in place.
 */
const VaultDatasets = ({
  busy,
  canRefresh,
  onRefresh,
  onPickAgain,
}: {
  busy: boolean;
  canRefresh: boolean;
  onRefresh: (target: VaultTarget) => void;
  onPickAgain: (target: VaultTarget) => void;
}) => {
  const datasets = useImportedDatasetStore((state) => state.datasets);
  const vaults = useMemo(() => [...datasets.values()].filter((dataset) => isObsidianDataset(dataset.id)), [datasets]);
  if (vaults.length === 0) return null;
  return (
    <section data-obsidian-datasets="" className="flex flex-col gap-1.5">
      <h4 className={PANE_SUBHEAD}>{OBSIDIAN_COPY.inScene}</h4>
      <ul className="flex flex-col gap-1.5">
        {vaults.map((dataset) => {
          const target = { datasetId: dataset.id, name: vaultName(dataset.id, dataset.name) };
          return (
            <li key={dataset.id} data-obsidian-dataset={dataset.id} className="flex flex-col gap-1">
              <span className="truncate text-[13px] font-medium text-foreground">{dataset.name}</span>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  aria-label={fillMessage(canRefresh ? OBSIDIAN_COPY.refreshLabel : OBSIDIAN_COPY.pickAgainLabel, {
                    name: dataset.name,
                  })}
                  onClick={() => (canRefresh ? onRefresh(target) : onPickAgain(target))}
                  className="max-sm:h-10"
                >
                  {canRefresh ? OBSIDIAN_COPY.refresh : OBSIDIAN_COPY.pickAgain}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

/**
 * The Obsidian entry's pane in the Connector library (registered by `registerObsidianConnector`):
 * pick a vault folder to bring it into the Scene, and Refresh a vault of this session in place.
 * It holds words and buttons only; reading, embedding, importing and remembering are all
 * `vaultSync`'s, so the pane renders what `bringInVault` and `refreshVault` hand back.
 *
 * Where the browser has `showDirectoryPicker` the folder is picked as a handle the app can keep,
 * so Refresh is offered. Where it has not (Safari, Firefox), a folder input reads a snapshot, and
 * each vault's row offers "Pick the vault again" in place of Refresh. Every pick and every Refresh
 * starts inside its click, since both the picker and a permission re-grant need the user gesture.
 *
 * A pick from the top button is never for a Dataset (`bringInVault` matches it by folder or makes
 * a new one). A pick from a Dataset's row or its problem line passes `into`, so it refreshes that
 * Dataset whatever folder the vault now lives in.
 */
export const ObsidianConnectPane = (_props: ConnectPaneProps) => {
  const supported = vaultPickingSupported();
  const input = useRef<HTMLInputElement>(null);
  /** The Dataset the folder input's next pick is for; set on every click, so a cancelled row pick is forgotten. */
  const inputFor = useRef<VaultTarget | null>(null);
  const { working, outcome, begin, run, idle, fail } = useVaultRuns();
  const busy = working !== null;

  const bringIn = (source: VaultSource, target: VaultTarget | null) =>
    run(target ? "pick-into" : "bring-in", target, (onProgress) =>
      bringInVault(source, target ? { onProgress, into: target.datasetId } : { onProgress }),
    );

  const pick = async (target: VaultTarget | null) => {
    if (!supported) {
      inputFor.current = target;
      input.current?.click();
      return;
    }
    // `pickVault()` runs here, before any await: the picker needs the click's gesture.
    begin(null);
    let handle: FileSystemDirectoryHandle;
    try {
      handle = await pickVault();
    } catch (error) {
      idle();
      if (!isCancel(error)) fail(error, target);
      return;
    }
    await bringIn({ handle }, target);
  };

  const pickFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    const target = inputFor.current;
    // Cleared once the list is taken, so picking the same folder again still fires `change`.
    event.target.value = "";
    if (files.length === 0) return;
    void run(target ? "pick-into" : "bring-in", target, async (onProgress) =>
      bringInVault(
        { picked: await readPickedFiles(files) },
        target ? { onProgress, into: target.datasetId } : { onProgress },
      ),
    );
  };

  const refresh = (target: VaultTarget) =>
    void run("refresh", target, (onProgress) => refreshVault(target.datasetId, { onProgress }));

  return (
    <div data-obsidian-pane="" className="flex flex-col gap-3">
      <p className={SAYS}>{OBSIDIAN_COPY.lead}</p>
      <div className="flex flex-col gap-2">
        {supported ? null : (
          <input
            ref={input}
            type="file"
            multiple
            {...FOLDER_INPUT}
            tabIndex={-1}
            aria-hidden="true"
            className="sr-only"
            onChange={pickFiles}
          />
        )}
        <Button type="button" size="sm" disabled={busy} onClick={() => void pick(null)} className="self-start max-sm:h-10">
          {OBSIDIAN_COPY.pick}
        </Button>
        {supported ? null : <p className={SAYS}>{OBSIDIAN_COPY.cannotKeep}</p>}
      </div>

      {working?.words ? <Working words={working.words} /> : null}

      {outcome?.kind === "found" ? <Found synced={outcome.synced} /> : null}
      {outcome?.kind === "instruction" ? (
        <p role="status" data-obsidian-instruction="" className="text-[12.5px] leading-snug text-foreground">
          {outcome.line}
        </p>
      ) : null}
      {outcome?.kind === "problem" ? (
        <div className="flex flex-col items-start gap-1.5">
          <div role="alert" data-obsidian-problem="" className="flex flex-col gap-1">
            {outcome.lines.map((line) => (
              <p key={line} className={PROBLEM}>
                {line}
              </p>
            ))}
          </div>
          {outcome.pickInto ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void pick(outcome.pickInto)}
              className="max-sm:h-10"
            >
              {OBSIDIAN_COPY.pickAgain}
            </Button>
          ) : null}
        </div>
      ) : null}

      <VaultDatasets busy={busy} canRefresh={supported} onRefresh={refresh} onPickAgain={(target) => void pick(target)} />
    </div>
  );
};
