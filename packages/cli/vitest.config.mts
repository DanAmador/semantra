// No imports on purpose: web's vitest runs this package (`pnpm --filter web exec vitest run --root ../cli`),
// and this package has no vite of its own to resolve `vite/config` from.
export default {
  resolve: {
    // The tests read core from source, like the bundle, so they need no core build.
    alias: { "@semantra/core": new URL("../core/index.ts", import.meta.url).pathname },
  },
  test: { environment: "node", include: ["test/**/*.test.ts"] },
};
