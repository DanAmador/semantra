// No imports on purpose: web's vitest runs this package (`pnpm --filter web exec vitest run --root ../cli`),
// and this package has no vite of its own to resolve `vite/config` from.
export default {
  resolve: {
    // The tests read core from source, like the bundle, so they need no core build.
    alias: { "@semantra/core": new URL("../core/index.ts", import.meta.url).pathname },
  },
  // These tests write real files and start real workers: on a loaded machine one can take far longer than vitest's 5 s.
  test: { environment: "node", include: ["test/**/*.test.ts"], testTimeout: 30_000 },
};
