import type { SignInProvider } from "@/shared/auth/AuthProvider";

/**
 * The providers every sign-in offers, in their order (#218): the sign-in page's buttons and the
 * Obsidian plugin's sign-in dialog (plugin spec §13). Apart from `AuthProvider`, which tests mock.
 */
export const SIGN_IN_PROVIDERS: readonly SignInProvider[] = ["google", "github"];
