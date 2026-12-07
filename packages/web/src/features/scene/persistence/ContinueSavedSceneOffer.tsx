import { History, X } from "lucide-react";

import { useSavedSceneOfferStore } from "./savedSceneOffer";

import { useSessionQueryActivityStore } from "@/shared/store/sessionQueryActivityStore";

/**
 * The opt-in to bring back the previous session's scene. Only while there is a saved
 * scene with at least one user query, and only before the visitor has started
 * something new this session; gone once used or dismissed.
 */
export const ContinueSavedSceneOffer = () => {
  const saved = useSavedSceneOfferStore((s) => s.saved);
  const continueSavedScene = useSavedSceneOfferStore((s) => s.continueSavedScene);
  const dismiss = useSavedSceneOfferStore((s) => s.dismiss);
  const hasRunQuery = useSessionQueryActivityStore((s) => s.hasRunQuery);

  if (!saved || hasRunQuery) return null;
  const count = saved.userQueryCount;

  return (
    // Below `sm` the row wraps: the words, then the buttons on a row of their own, so Dismiss never
    // ends up past the screen's edge (#186). From `sm` it is one row.
    <div className="mb-4 flex items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 max-sm:flex-wrap">
      <p className="text-[13px] text-slate-300">
        <span className="font-medium text-slate-100">Welcome back.</span> Your last Scene is saved in
        this browser.
      </p>
      <div className="flex min-w-0 items-center gap-1 max-sm:w-full max-sm:justify-between sm:shrink-0">
        <button
          type="button"
          onClick={() => void continueSavedScene()}
          className="flex min-w-0 items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-left text-[12px] font-medium text-amber-100 transition-colors hover:bg-amber-500/20"
        >
          <History className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {`Continue where you left off (${count} ${count === 1 ? "query" : "queries"})`}
        </button>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss"
          className="shrink-0 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-slate-100"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};
