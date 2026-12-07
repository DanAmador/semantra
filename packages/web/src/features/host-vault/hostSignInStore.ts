import { create } from "zustand";

/**
 * The host's sign-in dialog (ticket 012; Obsidian plugin spec §13): open or not, and whether Open
 * in Semantra waits on it. Its own small module, so the Account slot and the Save dialog can open it
 * without loading Open in Semantra's Save.
 */
interface HostSignInState {
  /** The sign-in dialog shows. */
  signInOpen: boolean;
  /** Open in Semantra waits for the sign-in, and runs once it is in. Without it the dialog's words are neutral. */
  pending: boolean;
}

export const useOpenInSemantraStore = create<HostSignInState>(() => ({ signInOpen: false, pending: false }));

/** A sign-in for its own sake (the Account slot, the Save dialog): nothing waits on it. */
export const openHostSignIn = (): void => useOpenInSemantraStore.setState({ signInOpen: true, pending: false });

/** The dialog closed by the person: Open in Semantra no longer waits. A sign-in under way still lands. */
export const closeSignInDialog = (): void => useOpenInSemantraStore.setState({ signInOpen: false, pending: false });
