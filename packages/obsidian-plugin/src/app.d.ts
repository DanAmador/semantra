// packages/obsidian-plugin/src/app.d.ts
// The app's library (Task 8), aliased by esbuild. An ambient module may not import by relative
// path, so the port's type comes in through an import type.
declare module "@semantra/app" {
  export function mountSemantra(
    element: HTMLElement,
    host: import("../../web/src/shared/host/hostPort").HostPort,
  ): { unmount(): void };
}

/** Which edition esbuild is building (`--edition`): the owner's local one, or the public one (spec R1, R37). */
declare const __SEMANTRA_EDITION__: "local" | "public";

/**
 * The file the public edition fetches for Similar, onnxruntime's WASM (ticket 037), with the hash it must
 * have: esbuild writes it from `packages/web/similarFiles.json`. `null` in the local edition, which keeps its own.
 */
declare const __SEMANTRA_SIMILAR__: import("./host/similarFiles").SimilarPins | null;

/** Similar's Worker in the public edition, as text (ticket 294): esbuild bundles the pinned copy. `null` in the local edition. */
declare const __SEMANTRA_WORKER__: string | null;
