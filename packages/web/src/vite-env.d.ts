/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Static demo UI mode: feature gates, stub auth, /scene default route. */
  readonly VITE_STATIC?: string;
  /** When "true", start MSW (mock backend) in a dev run. Prod static builds always mock. */
  readonly VITE_MOCK?: string;
  readonly VITE_BASE_PATH?: string;
  readonly VITE_SERVER_URL?: string;
  readonly VITE_PROJECT_ID?: string;
  readonly VITE_AUTH_MODE?: "stub" | "supabase";
  /** The development stub account's own id and email. */
  readonly VITE_STUB_USER_ID?: string;
  readonly VITE_STUB_USER_EMAIL?: string;
  readonly VITE_SUPABASE_URL?: string;
  /** Supabase's current key name (`sb_publishable_…`). Preferred. */
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  /** Legacy name for the same public key — accepted as a fallback. */
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** Where the Lean entry opens all of Mathlib from when asked (#272): a link to the gzipped proof map. Empty: none. */
  readonly VITE_LEAN_MATHLIB_URL?: string;
  /** "true" in the public Obsidian plugin only (ticket 292): no Account, sign-in, Save or Share. */
  readonly VITE_LOCAL_ONLY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}


/** False in the Obsidian plugin's app build (plugin spec R8): no transformers.js, no onnxruntime. */
declare const __SEMANTRA_MEANING__: boolean;
/** True in the Obsidian plugin's app build: the app is mounted inside another app's document. */
declare const __SEMANTRA_EMBEDDED__: boolean;

/**
 * The private Connectors' packs this build includes (#192), written by the build
 * (`privateConnectorBuild.ts`): empty where the workspace has no private package. Only the pack
 * loader reads it (`features/private-connectors/loadPrivateConnectorPacks.ts`).
 */
declare module "virtual:semantra/private-connector-packs" {
  export const privateConnectorPacks: readonly {
    id: string;
    load: () => Promise<import("@/features/private-connectors/privateConnectorPack").PrivateConnectorPack>;
  }[];
}
