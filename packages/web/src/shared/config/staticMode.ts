/**
 * Build-time constant, true only in the frontend-only static demo build. Orthogonal to `devMode`
 * (a persisted debug toggle); see AGENTS.md invariant 12.
 */
export const isStaticMode = import.meta.env.VITE_STATIC === "true";

/**
 * True only when `/api/v1/*` should actually be answered from the MSW mock handlers instead of a
 * real backend: the deployed static demo (a production build) or an explicit mock dev run
 * (`VITE_MOCK=true`, e.g. `dev:static`). Narrower than {@link isStaticMode} on purpose — a normal
 * `dev:all` run with `VITE_STATIC=true` set locally still has a real backend (`dev:server`) and
 * must keep talking to it; only the UI-gating parts of static mode should be on. Single source of
 * truth for `main.tsx` (`startMocks`) and `shared/api/serverFetch.ts` — do not recompute inline.
 */
export const mockApiEnabled =
  isStaticMode && (import.meta.env.PROD || import.meta.env.VITE_MOCK === "true");
