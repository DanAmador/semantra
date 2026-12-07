import { useSceneFit } from "@/features/shell/zones/sceneFit";

/**
 * How the toolbar's buttons answer to width: to the Scene's own width (`sceneFit.ts`), not the
 * window's. What is on the bar and what is in the overflow is `toolbarItems`; this is only the
 * look of the buttons that stay (their words).
 */
export interface ToolbarFit {
  /** On the words of Group, Order by and View: from `labels`. */
  labelClass: string;
  /** On Share's word: from `shareWord`; below it Share is its icon. */
  shareWordClass: string;
  /** The View button's own class: it never shrinks, since it is the only way to a Layout or a Panel. */
  viewButtonClass: string;
}

export const useToolbarFit = (): ToolbarFit => {
  const fit = useSceneFit();
  return {
    labelClass: fit.labels ? "inline" : "hidden",
    shareWordClass: fit.shareWord ? "inline" : "hidden",
    viewButtonClass: fit.labels ? "shrink-0 gap-1 px-2" : "shrink-0 w-8 px-0 max-sm:w-9",
  };
};
