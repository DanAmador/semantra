import { useGraphStore } from "@/entities/brain/store";
import { getImportedDataset } from "@/entities/query/lib/importedConnector/datasetStore";
import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import { runNamedQuery } from "@/entities/query/lib/runNamedQuery";
import { uniqueHandle, type NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { writeAs } from "@/features/interaction/state/recordingFence";
import { removeStructuralQuery, setStructuralEnabled } from "@/features/scene/query-explorer/structuralQueryControls";
import type { HostItems } from "@/shared/host/hostPort";
import { cancelScheduled, schedule } from "@/shared/lib/deterministicClock";
import { errorMessage } from "@/shared/lib/errors";

export const VAULT_DROP_PREFIX = "vault-drop:";
export const vaultDropQueryId = (datasetId: string): string => `${VAULT_DROP_PREFIX}${datasetId}`;

/** A note's name as Obsidian shows it: the file name without its folder or `.md`. */
export const noteName = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "From Obsidian: wayfinder/", "From Obsidian: Note", "From Obsidian: 3 notes and 1 folder". */
export const dropLabel = (items: HostItems): string => {
  if (items.folders.length + items.notes.length === 1) {
    return `From Obsidian: ${items.folders[0] !== undefined ? `${items.folders[0]}/` : noteName(items.notes[0])}`;
  }
  const parts = [
    ...(items.notes.length > 0 ? [count(items.notes.length, "note", "notes")] : []),
    ...(items.folders.length > 0 ? [count(items.folders.length, "folder", "folders")] : []),
  ];
  return `From Obsidian: ${parts.join(" and ")}`;
};

/** How long a newer drop waits for an older run to end before it goes on without it. */
const SUPERSEDE_WAIT_MS = 10_000;

interface Flight {
  controller: AbortController;
  /** Settles when the claimant is done, whatever it did; never rejects. */
  ended: Promise<void>;
}
/** The newest claim per Dataset (a drop, or Show the whole vault), and the claim that has the drop now. */
const newest = new Map<string, number>();
const inFlight = new Map<string, Flight>();
let claims = 0;

/** What the vault was last asked to show, as a number: another one means it was asked for something else since. */
export const latestVaultClaim = (datasetId: string): number => newest.get(datasetId) ?? 0;

/** Whether `ended` settled within `ms` (false: the wait timed out). */
const endedWithin = (ended: Promise<void>, ms: number): Promise<boolean> =>
  new Promise((resolve) => {
    const timer = schedule(() => resolve(false), ms);
    void ended.then(() => {
      cancelScheduled(timer);
      resolve(true);
    });
  });

export interface VaultDropClaim {
  /** False once something newer (a drop, or Show the whole vault) has claimed the drop. Check it after every wait. */
  isCurrent: () => boolean;
  /** Aborted when something newer claims the drop. */
  signal: AbortSignal;
}

/**
 * Run `body` as the one claimant of the vault's drop, latest wins. The claim is taken at once; the
 * claimant before it is told to stop (its signal aborts) and waited for, at most
 * {@link SUPERSEDE_WAIT_MS}: past that a warning is logged and this goes on without it, the older
 * claimant superseded (its `isCurrent` is false, and a run of it that was aborted commits nothing,
 * see `runNamedQuery`, though a connector that ignores the signal still fetches to its end). The body
 * does not run when something newer claimed meanwhile. Show the whole vault claims too, so a
 * late-finishing older drop cannot switch itself on after it, and a drop arriving during Show the
 * whole vault's re-enable waits for it.
 */
export const withVaultDrop = async (datasetId: string, body: (claim: VaultDropClaim) => Promise<void>): Promise<void> => {
  const token = ++claims;
  newest.set(datasetId, token);
  const controller = new AbortController();
  let release: () => void = () => undefined;
  const flight: Flight = { controller, ended: new Promise<void>((resolve) => (release = resolve)) };
  const previous = inFlight.get(datasetId);
  inFlight.set(datasetId, flight);
  const isCurrent = () => newest.get(datasetId) === token;
  try {
    if (previous) {
      previous.controller.abort();
      if (!(await endedWithin(previous.ended, SUPERSEDE_WAIT_MS))) {
        console.warn(`Semantra: an earlier Show in Semantra did not end within ${SUPERSEDE_WAIT_MS / 1000} s. Going on without it.`);
      }
    }
    if (isCurrent()) await body({ isCurrent, signal: controller.signal });
  } finally {
    release();
    if (inFlight.get(datasetId) === flight) inFlight.delete(datasetId);
  }
};

/** The host command a drop runs for: its warnings name it (F13). */
export type VaultDropCommand = "Show in Semantra" | "Show the open note";

const refuse = (command: VaultDropCommand, reason: string): void => console.warn(`Semantra: ${command} did nothing. ${reason}`);

/**
 * Show exactly these vault items (plugin spec §10): every enabled remote query in the Scene is
 * switched off (kept and listed, R15), and one `load within` query, replaced on every drop, brings
 * in the roots, what they contain and a note's links. Groupings, styles and paths stay. Nothing
 * switches the whole vault back on by itself. Drops are one at a time and the newest wins
 * ({@link withVaultDrop}). When it cannot act it warns in the console and changes nothing.
 *
 * `automatic`: the pane follows the open note, nobody asked for a change, so it is no undo step.
 */
export const showOnlyVaultItems = async (
  datasetId: string,
  items: HostItems,
  options: { label?: string; hops?: 1 | 2; command?: VaultDropCommand; automatic?: boolean } = {},
): Promise<void> => {
  const command = options.command ?? "Show in Semantra";
  const write = writeAs(options.automatic);
  const roots = [...items.folders, ...items.notes];
  if (roots.length === 0) return refuse(command, "There was nothing to show.");
  if (!useSceneDataSourceStore.getState().attachedSources.has(datasetId)) {
    return refuse(command, `The vault's Dataset (${datasetId}) is not in the Scene.`);
  }
  const dropId = vaultDropQueryId(datasetId);
  await withVaultDrop(datasetId, async ({ isCurrent, signal }) => {
    // The Dataset may have left the Scene while this waited its turn.
    const connectorId = useSceneDataSourceStore.getState().attachedSources.get(datasetId)?.connectorId;
    if (!connectorId) return refuse(command, `The vault's Dataset (${datasetId}) is not in the Scene.`);
    for (const query of useNamedQueryStore.getState().queries) {
      if (query.id === dropId || query.producer.kind !== "remote" || query.enabled === false) continue;
      await write(() => setStructuralEnabled(query.id, false));
      if (!isCurrent()) return;
    }
    const previous = useNamedQueryStore.getState().queries.find((query) => query.id === dropId);
    const store = useNamedQueryStore.getState();
    const query: NamedQuery = {
      id: dropId,
      handle: previous?.handle ?? uniqueHandle("from_obsidian", queryHandleSet(store.queries)),
      label: options.label ?? dropLabel(items),
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId,
          sourceId: datasetId,
          sourceName: getImportedDataset(datasetId)?.name ?? datasetId,
          operation: { kind: "load", within: { roots, ...(options.hops === 2 ? { hops: 2 as const } : {}) } },
        },
      },
    };
    write(() => {
      if (previous) removeStructuralQuery(dropId);
      store.upsert(query);
    });
    store.setStatus(query.handle, { state: "running", enabled: true });
    try {
      await runNamedQuery(query, { brain: useGraphStore.getState().brain, sourceId: datasetId, signal });
    } catch (error) {
      // An older run that was superseded fails quietly: its query is the newer one's to replace.
      if (isCurrent()) {
        useNamedQueryStore.getState().setStatus(query.handle, { state: "error", error: errorMessage(error, String(error)), enabled: false });
      }
    }
  });
};
