import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router-dom";

import { ROUTES } from "@/shared/config/routes";
import { WORKSPACE_COPY } from "@/shared/copy/workspaceCopy";
import { getHost, useHostValue } from "@/shared/host/currentHost";

const LINE =
  "group/workspace -mx-1 -mt-0.5 flex min-w-0 flex-col rounded-md px-1 py-0.5 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:mt-0 max-sm:min-h-9 max-sm:justify-center";

const OPEN_ARROW = (
  <ArrowUpRight
    aria-hidden="true"
    className="h-3.5 w-3.5 shrink-0 text-slate-400 group-hover/workspace:text-slate-50"
  />
);

/**
 * The Workspace's name on the Scene card (#204, #203 ruling 6): "Workspace" in a browser (a browser's
 * Workspace is never saved here; a saved one needs an Account, #219) or the vault's name in Obsidian
 * (ui-audit/363, with no "Not saved" line), as the way to the Workspace overview. A name longer
 * than its room ends in an ellipsis, and its hint has it whole.
 *
 * On a phone the card is only as wide as the toolbar leaves it, and every line it gains is taken
 * from the panels under it (#186). So there the name is one small line, a touch target's height,
 * and what is kept is left to a screen reader: the overview says it in full.
 */
export const WorkspaceLine = () => {
  const host = getHost();
  const vault = useHostValue(host.vault);
  const vaultName = (host.vaultName ?? vault?.name)?.trim() || undefined;
  const name = vaultName ?? WORKSPACE_COPY.browserName;
  return (
    <Link
      to={ROUTES.workspace}
      title={`${name}. ${WORKSPACE_COPY.openOverview}`}
      data-workspace-line=""
      className={LINE}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <span
          data-workspace-name=""
          className="min-w-0 truncate font-serif text-lg leading-tight text-slate-50 max-sm:text-sm"
        >
          {name}
        </span>
        {OPEN_ARROW}
      </span>
      {vaultName ? null : (
        <span className="min-w-0 truncate text-xs text-slate-400 max-sm:sr-only">{WORKSPACE_COPY.notSaved}</span>
      )}
    </Link>
  );
};
