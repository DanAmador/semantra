/** Path labels are now derivation output: the `system:path-label` query reads `pathStore`
 * directly. Kept as a no-op so its `Graph.tsx` mount point stays stable. */
export const usePathLabelOverlay = () => null;
