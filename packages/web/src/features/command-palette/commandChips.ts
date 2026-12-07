/** The palette's ONE chip vocabulary, shared by suggestion rows and the remote query card. Kinds map to hues by ROLE, not connector: `action` runs, `source` is what it runs against, `query`/`selector` are resolved references, `effector` modifies a set. */
export const getChipStyles = (kind: string) => {
  switch (kind) {
    case "action":
      return "border-violet-500/30 text-violet-300 bg-violet-950/30 font-mono text-[9px]";
    case "source":
      return "border-sky-500/30 text-sky-300 bg-sky-950/30 font-mono text-[9px]";
    case "effector":
      return "border-amber-500/30 text-amber-300 bg-amber-950/30 font-mono text-[9px]";
    case "selector":
    case "query":
      return "border-emerald-500/30 text-emerald-300 bg-emerald-950/30 font-mono text-[9px]";
    // The verb-less triple grammar's predicate pick, rose to match the inline property pill's own hue.
    case "property":
      return "border-rose-500/30 text-rose-300 bg-rose-950/30 font-mono text-[9px]";
    default:
      return "border-slate-800 text-slate-400 font-mono text-[9px]";
  }
};
