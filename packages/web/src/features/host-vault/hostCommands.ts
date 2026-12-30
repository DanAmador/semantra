import { setHostCommandRunner } from "./hostCommandRunner";
import { onHostVaultReady, presentHostVaultDatasetId } from "./hostVaultSync";
import { openInSemantra } from "./openInSemantra";
import { noteName, showOnlyVaultItems } from "./vaultDrop";
import { cancelShownRestore } from "./vaultShown";
import { NO_VAULT, showWholeVault } from "./wholeVault";

import { groupNotesByMeaning } from "@/features/scene/query-explorer/noteGroupsDoor";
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

/** What a command is called where it is run (the command palette), for its warnings (F13). */
const commandName = (command: HostCommand): string => {
  switch (command.kind) {
    case "show-items":
      return "Show in Semantra";
    case "local-view":
      return "Show the open note";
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

export { showWholeVault };

/** Obsidian's local graph: a note and what lies within `hops`, as the exclusive load. */
export const showNoteAndLinks = (datasetId: string, path: string, hops: 1 | 2, options: { automatic?: boolean } = {}): Promise<void> =>
  showOnlyVaultItems(
    datasetId,
    { notes: [path], folders: [] },
    { hops, label: `${noteName(path)} and its links${hops === 2 ? ", 2 deep" : ""}`, command: "Show the open note", ...options },
  );

export const handleHostCommand = async (command: HostCommand): Promise<void> => {
  if (command.kind === "show-vault") return showWholeVault();
  // The public edition's command (ticket 012): the Scene as it is when the host has no vault.
  // The local-only public plugin (ticket 292) registers no such command, and carries no Save behind it.
  if (command.kind === "open-in-semantra") return isLocalOnly ? undefined : openInSemantra();
  const datasetId = presentHostVaultDatasetId();
  if (!datasetId) return console.warn(`Semantra: ${commandName(command)} did nothing. ${NO_VAULT}`);
  if (command.kind === "group-by-meaning") return groupNotesByMeaning(datasetId);
  if (command.kind === "show-items") return showOnlyVaultItems(datasetId, command.items);
  await showNoteAndLinks(datasetId, command.path, command.depth);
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
    cancelShownRestore();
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
