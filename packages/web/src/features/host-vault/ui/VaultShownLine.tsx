import { X } from "lucide-react";
import { useState } from "react";

import { useHostVaultReady, presentHostVaultDatasetId } from "../hostVaultSync";
import { isVaultFolder, shownLine, vaultShown } from "../vaultShown";
import { showWholeVault } from "../wholeVault";

import { useGraphStore } from "@/entities/brain/store";
import { useGraphEvents } from "@/entities/brain/store/useGraphEvents";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { getHost, useHostValue } from "@/shared/host/currentHost";
import { Button } from "@/shared/ui";

/**
 * What the plugin's pane shows, in one line, with a cross back to the whole vault (ticket 318). Gone
 * with the whole vault drawn, and with nothing drawn (the start card stands then).
 */
export const VaultShownLine = () => {
  const host = getHost();
  useHostValue(host.vault);
  useHostVaultReady();
  const queries = useNamedQueryStore((s) => s.queries);
  const brain = useGraphStore((s) => s.brain);
  const [hasNodes, setHasNodes] = useState(() => brain.graph.order > 0);
  useGraphEvents({ structuralChange: () => setHasNodes(brain.graph.order > 0) });

  const datasetId = presentHostVaultDatasetId();
  const line = datasetId ? shownLine(vaultShown(queries, datasetId), isVaultFolder(host)) : null;
  if (!line || !hasNodes) return null;

  return (
    <div
      data-vault-shown=""
      className="pointer-events-auto flex max-w-full items-center gap-1 rounded-xl border border-border bg-card/80 py-0.5 pl-3 pr-0.5 text-sm text-foreground shadow-lg backdrop-blur-xl"
    >
      <span className="truncate" title={line}>
        {line}
      </span>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7 shrink-0"
        aria-label="Show the whole vault"
        title="Show the whole vault"
        onClick={() => {
          showWholeVault().catch((error: unknown) => console.error("Semantra: Show the whole vault failed.", error));
        }}
      >
        <X />
      </Button>
    </div>
  );
};
