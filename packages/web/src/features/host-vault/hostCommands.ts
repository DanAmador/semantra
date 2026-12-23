import { setHostCommandRunner } from "./hostCommandRunner";
import { onHostVaultReady, presentHostVaultDatasetId } from "./hostVaultSync";
import { openInSemantra } from "./openInSemantra";
import { noteName, showOnlyVaultItems, vaultDropQueryId, withVaultDrop } from "./vaultDrop";

import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { openImportedSource } from "@/features/datasets/model/importGraph";
import { groupNotesByMeaning } from "@/features/scene/query-explorer/noteGroupsDoor";
import { setStructuralEnabled } from "@/features/scene/query-explorer/structuralQueryControls";
import { isLocalOnly } from "@/shared/auth/localOnly";
import type { HostCommand, HostItems, HostPort } from "@/shared/host/hostPort";
import { assertNever } from "@/shared/lib/assertNever";
import { cancelScheduled, now, schedule, type TimerHandle } from "@/shared/lib/deterministicClock";

/** How long a command waits for the vault's Dataset to exist (a pane opened by the command itself, still on its first import, or a Dataset the person removed). */
const ARRIVAL_WAIT_MS = 15_000;
/**
 * The same for Show the whole vault (ticket 310): it names no items, so it means the same whenever the vault is in,
 * and 5,000 notes can take over 20 s to be read after a restart.
 */
const WHOLE_VAULT_WAIT_MS = 180_000;

const NO_VAULT = "Semantra has no vault in the Scene.";

/**
 * The vault's own load back on, and the drop's query off. It takes the drop first ({@link withVaultDrop}):
 * a drop still running is ended, so it cannot switch itself on again after this; a drop that comes
 * while this runs waits for it, and wins (this stops switching the vault's load back on).
 */
export const showWholeVault = async (): Promise<void> => {
  const datasetId = presentHostVaultDatasetId();
  if (!datasetId) return console.warn(`Semantra: Show the whole vault did nothing. ${NO_VAULT}`);
  await withVaultDrop(datasetId, async ({ isCurrent }) => {
    const queries = useNamedQueryStore.getState().queries;
    const drop = queries.find((query) => query.id === vaultDropQueryId(datasetId));
    if (drop && drop.enabled !== false) await setStructuralEnabled(drop.id, false);
    let loaded = false;
    for (const query of queries) {
      if (!isCurrent()) return;
      if (query.producer.kind !== "remote") continue;
      const { plan } = query.producer;
      if (plan.sourceId !== datasetId || plan.operation.kind !== "load" || plan.operation.within) continue;
      loaded = true;
      if (query.enabled === false) await setStructuralEnabled(query.id, true);
    }
    // The vault opens with nothing drawn: the first Show the whole vault makes its load, grouped by folder.
    if (loaded || !isCurrent()) return;
    const source = useSceneDataSourceStore.getState().attachedSources.get(datasetId);
    if (!source) return console.warn(`Semantra: Show the whole vault did nothing. ${NO_VAULT}`);
    await openImportedSource({ sourceId: datasetId, sourceName: source.sourceName, connectorId: source.connectorId });
  });
};

/** What a command is called where it is run (the command palette), for its warnings (F13). */
const commandName = (command: HostCommand): string => {
  switch (command.kind) {
    case "show-items":
      return "Show in Semantra";
    case "local-view":
      return "Local view";
    case "show-vault":
      return "Show the whole vault";
    case "group-by-meaning":
      return "Group notes by meaning";
    case "open-in-semantra":
      // Never sent in the local-only public plugin (ticket 292), whose file names no such command.
      return isLocalOnly ? "A command" : "Open in Semantra";
    default:
      return assertNever(command);
  }
};

export const handleHostCommand = async (command: HostCommand): Promise<void> => {
  if (command.kind === "show-vault") return showWholeVault();
  // The public edition's command (ticket 012): the Scene as it is when the host has no vault.
  // The local-only public plugin (ticket 292) registers no such command, and carries no Save behind it.
  if (command.kind === "open-in-semantra") return isLocalOnly ? undefined : openInSemantra();
  const datasetId = presentHostVaultDatasetId();
  if (!datasetId) return console.warn(`Semantra: ${commandName(command)} did nothing. ${NO_VAULT}`);
  if (command.kind === "group-by-meaning") return groupNotesByMeaning(datasetId);
  if (command.kind === "show-items") return showOnlyVaultItems(datasetId, command.items);
  // Obsidian's local graph: the open note and what lies within the depth, as the exclusive load.
  await showOnlyVaultItems(
    datasetId,
    { notes: [command.path], folders: [] },
    { hops: command.depth, label: `Local view: ${noteName(command.path)}, depth ${command.depth}`, command: "Local view" },
  );
};

/** The items a command names, when it names some. */
const itemsOfCommand = (command: HostCommand): HostItems | null => {
  if (command.kind === "show-items") return command.items;
  if (command.kind === "local-view") return { notes: [command.path], folders: [] };
  return null;
};

/**
 * Whether a command needs the vault's Dataset: one that names items does, so do Show the whole vault and Group notes by
 * meaning, and so does Open in Semantra while the host has a vault, or it would save the Scene before the vault is in (F7).
 */
const needsVault = (command: HostCommand, host: HostPort): boolean =>
  itemsOfCommand(command) !== null || command.kind === "show-vault" || command.kind === "group-by-meaning" || (command.kind === "open-in-semantra" && host.vault.get() !== null);

/**
 * Hear the host's commands. Show in Semantra on a closed pane opens the pane and then asks, and the
 * vault's Dataset does not exist yet: the command waits (bounded) for it, and a newer command or
 * stopping drops the wait.
 */
export const startHostCommands = (host: HostPort): (() => void) => {
  let cancelWait: (() => void) | null = null;
  const run = (command: HostCommand) => {
    cancelWait?.();
    cancelWait = null;
    if (!needsVault(command, host) || presentHostVaultDatasetId()) {
      void handleHostCommand(command);
      return;
    }
    const waitMs = command.kind === "show-vault" ? WHOLE_VAULT_WAIT_MS : ARRIVAL_WAIT_MS;
    const deadline = now() + waitMs;
    let done = false;
    let timer: TimerHandle | null = null;
    let stopWatching = () => {};
    const stop = () => {
      done = true;
      stopWatching();
      if (timer !== null) cancelScheduled(timer);
      timer = null;
    };
    stopWatching = onHostVaultReady(() => {
      if (done) return;
      // The deadline first: a vault that arrives after it is not what the person asked to see.
      const late = now() > deadline;
      stop();
      if (late) console.warn(`Semantra: ${commandName(command)} did nothing. The vault arrived after the wait ended.`);
      else void handleHostCommand(command);
    });
    // The vault may never arrive: the wait ends at the deadline on its own, not on the next event.
    timer = schedule(() => {
      if (done) return;
      stop();
      console.warn(`Semantra: ${commandName(command)} did nothing. The vault did not arrive within ${waitMs / 1000} s.`);
    }, waitMs);
    cancelWait = stop;
  };
  const unsubscribe = host.onCommand(run);
  const unregister = setHostCommandRunner(run);
  return () => {
    unsubscribe();
    unregister();
    cancelWait?.();
  };
};
