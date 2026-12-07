import { Link } from "react-router-dom";

import { WORKSPACE_COPY } from "@/shared/copy/workspaceCopy";

import { Workbench } from "@/features/shell/workbench/Workbench";
import { ROUTES } from "@/shared/config/routes";
import { Button } from "@/shared/ui/primitives/button";
import { Card } from "@/shared/ui/primitives/card";

/**
 * No Scene is alive behind the page: it was opened on its own, or the tab was reloaded. The
 * Workspace overview (#204) and a Dataset's page (#205) both say so, the same way, and offer the
 * way to the Scene, which boots it.
 */
export const NothingOpen = () => (
  <Workbench title={WORKSPACE_COPY.empty.title} width="wide" workspaceLinks>
    <Card data-workspace-empty="" className="p-6 text-sm">
      <h2 className="font-semibold leading-none tracking-tight">{WORKSPACE_COPY.empty.heading}</h2>
      <p className="mb-4 mt-1.5 max-w-xl text-muted-foreground">{WORKSPACE_COPY.empty.body}</p>
      <Button asChild>
        <Link to={ROUTES.scene}>{WORKSPACE_COPY.empty.openScene}</Link>
      </Button>
    </Card>
  </Workbench>
);
