import { toast } from "sonner";

import { useOpenInSemantraStore } from "./hostSignInStore";

import { vaultDatasetName } from "@/features/obsidian-connector/obsidianDataset";
import {
  SavedWorkspaceError,
  savedWorkspaceErrorMessage,
  type SavedWorkspaceSummary,
} from "@/features/saved-workspaces/savedWorkspaceApi";
import { saveNewWorkspace, saveOverWorkspace } from "@/features/scene/saved/saveWorkspace";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { finishSignInThroughHost } from "@/shared/auth/hostSignIn";
import { loadSupabaseAuth } from "@/shared/auth/loadSupabaseAuth";
import { hostedAppUrl, savedWorkspacePath } from "@/shared/config/routes";
import { getHost } from "@/shared/host/currentHost";
import type { HostPort } from "@/shared/host/hostPort";

/**
 * Open in Semantra inside Obsidian (ticket 012; plugin spec §13, R25): the existing Save into a
 * private Workspace (never a new upload path), then that Workspace's address on the hosted site, in
 * the system browser. Signed out, it opens the host's sign-in dialog and goes on once the sign-in
 * comes back (`shared/auth/hostSignIn.ts`, every embedded sign-in's one path).
 */

export { OBSIDIAN_RETURN_PATH, OBSIDIAN_RETURN_URL, signInThroughHost } from "@/shared/auth/hostSignIn";
export { closeSignInDialog, openHostSignIn, useOpenInSemantraStore } from "./hostSignInStore";

/** The words of Open in Semantra and the host's sign-in. No em dashes. */
export const OPEN_IN_SEMANTRA_COPY = {
  command: "Open in Semantra",
  title: "Sign in to open this vault in Semantra",
  body: "Your browser opens to sign in, then brings you back here. Nothing is uploaded until you are signed in.",
  /** A sign-in for its own sake (the Account slot, the Save dialog): nothing is about to be uploaded. */
  neutralTitle: "Sign in to Semantra",
  neutralBody: "Your browser opens to sign in, then brings you back here.",
  signInFailed: "Sign-in did not finish. Try again.",
  /** The local edition: a static build with no platform to save to (the plugin offers no such command there). */
  notAvailable: "Open in Semantra is not available in this edition.",
  cancel: "Cancel",
  saving: (name: string) => `Saving "${name}"…`,
  opened: (name: string) => `Saved "${name}". It opens in your browser.`,
} as const;

/** The name a vault's Workspace gets, with no vault: the Save dialog's own default. */
const UNTITLED = "Untitled Workspace";

let saving = false;

/** The one auth client, or null: a build with no Supabase project (the local edition) has none. */
const authClient = async () => {
  try {
    return (await loadSupabaseAuth()).getSupabaseAuth();
  } catch {
    return null;
  }
};

/**
 * Hear the host's sign-in returns (a host glue piece, `startHostGlue.ts`). A host without them (the
 * local edition's, a browser) has nothing to hear. A refused code says so and leaves the dialog
 * open; a session closes it and, if Open in Semantra waited, runs it. Stopping (the pane closing)
 * keeps a sign-in under way: the browser may still bring its code back, which the host keeps until
 * the pane opens again (F6). A new sign-in, or a session, ends it.
 */
export const startAuthReturn = (host: HostPort): (() => void) => {
  if (!host.onAuthReturn) return () => undefined;
  const stop = host.onAuthReturn((code) => {
    void finishSignInThroughHost(code).then(async (outcome) => {
      if (outcome === "refused") toast.error(OPEN_IN_SEMANTRA_COPY.signInFailed);
      if (outcome !== "signed-in") return;
      const { pending } = useOpenInSemantraStore.getState();
      useOpenInSemantraStore.setState({ signInOpen: false, pending: false });
      if (pending) await openInSemantra();
    });
  });
  return stop;
};

/** The Workspace is named after the host's vault: "Vault · <name>", as its Dataset is. */
const workspaceName = (): string => {
  const vault = getHost().vault.get();
  return vault ? vaultDatasetName(vault.name) : UNTITLED;
};

/**
 * The Save button's own Save: over the Workspace the Scene holds (an earlier Open in Semantra, or a
 * Save), else a new one. A held Workspace that is gone (deleted, or another Account's) gives way to
 * a new one, as the toolbar's Save does.
 */
const saveIntoWorkspace = async (name: string): Promise<SavedWorkspaceSummary> => {
  const held = useSceneSessionStore.getState().savedWorkspace;
  if (held) {
    try {
      return await saveOverWorkspace(held.id);
    } catch (err) {
      if (!(err instanceof SavedWorkspaceError && err.kind === "not-found")) throw err;
      useSceneSessionStore.getState().setSavedWorkspace(null);
    }
  }
  return saveNewWorkspace(name);
};

/**
 * Open in Semantra (R25). Signed out, the sign-in dialog opens and this runs again once the sign-in
 * is in; signed in, the Scene is saved as a private Workspace and its address opens in the system
 * browser. In a build with no platform (the local edition), it says so.
 */
export const openInSemantra = async (): Promise<void> => {
  const client = await authClient();
  if (!client) {
    toast.error(OPEN_IN_SEMANTRA_COPY.notAvailable);
    return;
  }
  let signedIn = false;
  try {
    signedIn = Boolean((await client.auth.getSession()).data.session);
  } catch {
    signedIn = false;
  }
  if (!signedIn) {
    useOpenInSemantraStore.setState({ signInOpen: true, pending: true });
    return;
  }
  if (saving) return;
  saving = true;
  const name = workspaceName();
  const toastId = toast.loading(OPEN_IN_SEMANTRA_COPY.saving(name));
  try {
    const saved = await saveIntoWorkspace(name);
    useSceneSessionStore.getState().setSavedWorkspace({ id: saved.id, name: saved.name });
    toast.success(OPEN_IN_SEMANTRA_COPY.opened(saved.name), { id: toastId });
    getHost().openExternal?.(hostedAppUrl(savedWorkspacePath(saved.id)));
  } catch (err) {
    console.debug("[open-in-semantra] could not save", err);
    if (err instanceof SavedWorkspaceError && err.kind === "signed-out") {
      // The session ended between the check and the Save: sign in again, then go on.
      toast.dismiss(toastId);
      useOpenInSemantraStore.setState({ signInOpen: true, pending: true });
      return;
    }
    toast.error(savedWorkspaceErrorMessage(err), { id: toastId });
  } finally {
    saving = false;
  }
};
