// packages/web/src/shared/host/hostPort.ts
/**
 * The one seam between Semantra and where it runs (plugin spec §6). The app calls a host only
 * through this port; an Obsidian adapter and a browser adapter implement it. No React and no app
 * imports here: the Obsidian plugin imports this file by relative path for its types and helpers.
 * An optional member is a capability: the app offers what the host has and hides what it lacks.
 */
import type { IndexMarker, SaveResult, VaultIndexSnapshot, VectorEntry, VectorIndex } from "@semantra/core";

export type Unsubscribe = () => void;

/** A value the host keeps and may change: read it now, or hear each change. */
export interface HostValue<T> {
  get: () => T;
  subscribe: (listener: (value: T) => void) => Unsubscribe;
}

/** A host is a name: the two known ones, or any other a later host brings. */
export type HostKind = "browser" | "obsidian" | (string & Record<never, never>);

export type HostColorRole =
  | "background"
  | "backgroundAlt"
  | "surface"
  | "border"
  | "borderHover"
  | "text"
  | "textMuted"
  | "textFaint"
  | "textAccent"
  | "accent"
  | "onAccent"
  | "error"
  | "graphNode"
  | "graphLine"
  | "graphText"
  | "graphTag"
  | "graphFocused"
  | "graphUnresolved";

export interface HostTheme {
  mode: "light" | "dark";
  /** Computed CSS colours, as getComputedStyle gives them. Absent when the host lends none. */
  colors?: Partial<Record<HostColorRole, string>>;
  fonts?: { interface?: string; monospace?: string };
  radius?: string;
}

/** Vault paths: notes ("a/b.md") and folders ("a/b"). */
export interface HostItems {
  notes: string[];
  folders: string[];
}

export type HostCommand =
  | { kind: "show-items"; items: HostItems }
  | { kind: "local-view"; path: string; depth: 1 | 2 }
  | { kind: "show-vault" }
  /** Sort the vault's notes into sinks by meaning. */
  | { kind: "group-by-meaning" }
  /** Save the Scene into a private Workspace and open it on the hosted site (ticket 012, the public edition). */
  | { kind: "open-in-semantra" };

export interface HostDrops {
  /** During dragover: does this drag carry vault items this host can name? Cheap and synchronous. */
  canRead: (event: DragEvent) => boolean;
  /** On drop: the vault items dragged, or null when there are none. */
  read: (event: DragEvent) => HostItems | null;
}

/** What reading the shared vector index found (ticket 031). */
export type HostVectorRead =
  | { kind: "ok"; index: VectorIndex }
  /** No file yet, or the host keeps none while Similar is off: nothing is known, and every note is to embed. */
  | { kind: "missing" }
  /**
   * Someone is writing the file this moment, or it is of a build this one cannot read: embed nothing, keep
   * what is shown, and read again at the next change. Nothing is overwritten.
   */
  | { kind: "unavailable"; why: "busy" | "foreign" };

/** A save, as {@link HostVectorIndex.save} answers: core's, or "skipped, off" while the host keeps no file. */
export type HostVectorSave = SaveResult | { status: "skipped"; why: "off" };

/** What the host's poll noticed in the index folder. */
export interface HostVectorChange {
  /** The vectors file changed under us (another writer saved), not by our own save. */
  file: boolean;
  /** Another writer's fresh marker (the CLI, say), or null when there is none. */
  others: IndexMarker | null;
}

/** Whether this writer got the marker: `busy` when another writer's is fresh. */
export type HostVectorClaim = { status: "claimed" } | { status: "busy"; marker: IndexMarker | null };

/**
 * The shared vector index the host keeps in the vault (`.semantra/vectors-<id>.json`, CONTEXT.md; ticket 031).
 * The Obsidian plugin implements it with Node's `fs` and the same store the CLI uses (core `indexStore.ts`), so a note
 * embedded by one is never embedded by the other. A host without it (a browser) keeps the app's IndexedDB cache.
 * A missing file, a file being written and a refused rename are answers, not rejections; `save` rejects only for a disk
 * error (a full disk), which its caller words.
 */
export interface HostVectorIndex {
  /** The index as the file holds it now. Parses again only when the file's size or time moved. */
  read: () => Promise<HostVectorRead>;
  /**
   * Adds the entries this writer made or touched (by the digest of the text): a fresh read, a merge, a prune,
   * a temp file, a rename and a read-back. Does nothing while the host keeps no index (`skipped`, `off`).
   */
  save: (delta: Readonly<Record<string, VectorEntry>>) => Promise<HostVectorSave>;
  /**
   * Hears the index folder change, from a poll of the two files' sizes and times (every few seconds, and only
   * while someone listens). Our own saves and our own marker are not changes.
   */
  watch: (listener: (change: HostVectorChange) => void) => Unsubscribe;
  /** Makes this writer's marker, `wx`: of two writers that start together one gets it. Writes nothing while the host keeps no index. */
  claim: () => Promise<HostVectorClaim>;
  /** Records progress on the marker this writer holds. A no-op without one. */
  beat: (done: number, total: number) => Promise<void>;
  /** Removes this writer's marker, if it still is ours. */
  release: () => Promise<void>;
  /** The fresh marker of another writer, or null. Never our own. */
  others: () => Promise<IndexMarker | null>;
}

/**
 * Why one note links to another (ticket 148): where the source writes the link. Plain text only,
 * never Markdown to render.
 */
export interface HostLinkPassage {
  /** The first link in the body: the lines around it, inside its paragraph, and where it sits in them. */
  body?: { lines: string[]; highlight: { line: number; start: number; end: number } };
  /** The property the first link in the properties sits under. */
  property?: string;
}

/** What the host offers about its vault beyond the index it always gives: dropped items, renames, link passages, a shared vector index. */
export interface HostVaultSource {
  drops?: HostDrops;
  /**
   * The vector index file the host shares with the CLI (ticket 031). Present: the vault's vectors are read from it and
   * saved to it, and a pass holds off while another writer's marker is fresh. Absent: the app's IndexedDB cache.
   */
  vectorIndex?: HostVectorIndex;
  /** Hears a note or folder take another path, before the vault is read again under it. */
  onRename?: (listener: (from: string, to: string) => void) => Unsubscribe;
  /** Where the note `source` links to the note `target` (vault paths); null when it does not. */
  linkPassage?: (source: string, target: string) => Promise<HostLinkPassage | null>;
}

/**
 * Small text values the app keeps between starts (its Layouts, settings, folds), by key. Each call may
 * throw where the store is refused; the app reads and writes through `hostStorage.ts`, which allows for it.
 */
export interface HostStorage {
  get: (key: string) => string | null;
  set: (key: string, value: string) => void;
  remove: (key: string) => void;
  /** The keys that hold a value. */
  keys: () => string[];
}

/** What the host offers for signing in. */
export interface HostAuth {
  /**
   * The public edition (plugin spec §13, R24): the one-time code a browser sign-in brought back
   * through `obsidian://semantra?do=auth&code=`, handed to the app, which trades it for a session
   * with the verifier it kept. The only way such a code reaches the app.
   */
  onAuthReturn?: (listener: (code: string) => void) => Unsubscribe;
}

/** What the host offers for files it keeps beside the app. */
export interface HostAssets {
  /** A host that asks the person before it fetches Similar's files. Without it, Similar just runs. */
  similar?: HostSimilar;
  /**
   * A file the host keeps beside the app, by plain file name (no folders), read the first time a
   * feature needs it: Similar's embedding worker and its WASM (ticket 022). Rejects with a message
   * written for people when the file is missing or cannot be read.
   *
   * The public edition does not carry the files: its host asks once, then fetches them (ticket 037),
   * and says how far it is through `onProgress` (bytes loaded of bytes in all the files it fetches).
   * A person who said no is a `SimilarDeclinedError` (`hostEmbed.ts`), not a failure.
   */
  readAsset?: (name: string, onProgress?: (loaded: number, total: number) => void) => Promise<ArrayBuffer>;
  /**
   * The host fetched files it did not have (the person turned Similar on in the host's settings): a
   * feature that gave up for want of them may try again.
   */
  onAssetsReady?: (listener: () => void) => Unsubscribe;
  /**
   * The person asked for something Similar does ("Similar notes"). A host where Similar was turned off
   * may ask them again from here on, its own question first; anywhere else nothing changes.
   */
  allowSimilar?: () => void;
}

/** The person's answer about Similar, and the host's settings where it is changed. */
export interface HostSimilar {
  /** "ask": not answered yet. "on": yes. "off": no. */
  mode: () => "ask" | "on" | "off";
  openSettings: () => void;
}

export interface HostPort extends HostVaultSource, HostAuth, HostAssets {
  kind: HostKind;
  /** The host's vault, as its own index has it; null until the first read, and always in a browser. */
  vault: HostValue<VaultIndexSnapshot | null>;
  /** The vault's name when the host has one, known before the first index read (ui-audit/363). */
  vaultName?: string;
  /** The note open in the host's editor, by vault path. */
  activeNote: HostValue<string | null>;
  /** Vault paths of the notes last open in the host, newest first; for the search's empty field. */
  recentNotes?: () => string[];
  theme: HostValue<HostTheme>;
  /** Where the app keeps its Layouts and settings: this browser's, or this vault's own. */
  storage: HostStorage;
  /** The host's way to the network, in the shape of `fetch` (Obsidian's `requestUrl`). Without it, the page's. */
  request?: typeof fetch;
  /** The Layout the host's pane opens in, when it asks for one. */
  preferredLayout?: "thin";
  /**
   * The host's own small store for this vault: what the pane showed last, so a reload brings it back
   * (ticket 318). `read` answers what was last written, unchecked.
   */
  viewMemory?: { read(): unknown; write(value: unknown): void };
  /**
   * Open the host's own settings on Semantra's tab. A host that has one is the only place for
   * settings: the app's Settings page is then not reachable (obsidian-launch 315).
   */
  openSettings?: () => void;
  /** The host asks the app to do something: Show in Semantra, a Local view, the whole vault. */
  onCommand: (listener: (command: HostCommand) => void) => Unsubscribe;
  /** Open a note; `event` is the click on the action that asked, so the host reads its modifiers. */
  /** The computer is an Apple one: its open-this gesture is ⌘, not Ctrl. */
  apple?: boolean;
  openNote?: (path: string, event: MouseEvent | null) => void;
  /** Preview a note: `event` is the real pointer event, `anchor` an element in the host's document. */
  hoverNote?: (path: string, event: MouseEvent, anchor: HTMLElement) => void;
  /**
   * Open an address outside the app, in the system browser. A host may refuse an address that is
   * not https ({@link isHttpsAddress}), so a caller offers it only https ones and lets the browser
   * or `window.open` follow the rest; never `preventDefault` first and then hand it an http one.
   */
  openExternal?: (url: string) => void;
}

/** Whether an address is https: the only kind a host's `openExternal` may open. */
export const isHttpsAddress = (url: string): boolean => /^https:\/\//i.test(url);

/**
 * The shape of a sign-in code coming back through the host (ticket 012, plugin spec R24): URL-safe
 * characters, of a sane length (Supabase's PKCE codes are UUIDs today). One rule for the plugin's
 * `obsidian://semantra` handler and the app's trade; the hosted `obsidian-return.html`, which cannot
 * import it, spells the same pattern, and a test holds the two equal.
 */
export const AUTH_RETURN_CODE = /^[A-Za-z0-9_-]{16,128}$/;

export const isAuthReturnCode = (code: unknown): code is string => typeof code === "string" && AUTH_RETURN_CODE.test(code);

export const createHostValue = <T>(initial: T): HostValue<T> & { set(value: T): void } => {
  let current = initial;
  const listeners = new Set<(value: T) => void>();
  return {
    get: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set: (value) => {
      if (Object.is(value, current)) return;
      current = value;
      for (const listener of [...listeners]) listener(value);
    },
  };
};

export interface HostCommands {
  onCommand: (listener: (command: HostCommand) => void) => Unsubscribe;
  emit: (command: HostCommand) => void;
}

/**
 * A command channel. A command sent before anyone listens (Show in Semantra on a closed pane: the
 * pane opens, then the app mounts and listens) is kept, the last one only, and handed to the first
 * listener.
 */
export const createHostCommands = (): HostCommands => {
  const listeners = new Set<(command: HostCommand) => void>();
  let pending: HostCommand | null = null;
  return {
    onCommand: (listener) => {
      listeners.add(listener);
      if (pending) {
        const command = pending;
        pending = null;
        listener(command);
      }
      return () => {
        listeners.delete(listener);
      };
    },
    emit: (command) => {
      if (listeners.size === 0) {
        pending = command;
        return;
      }
      for (const listener of [...listeners]) listener(command);
    },
  };
};
