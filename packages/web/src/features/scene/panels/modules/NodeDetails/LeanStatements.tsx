import { leanStatementsOf } from "@semantra/core";
import { ExternalLink } from "lucide-react";

import { openAddress } from "@/shared/host/openAddress";

/**
 * A famous Lean node's statements (#280): one row per Lean declaration that states it, each
 * opening its page in the Mathlib docs. Nothing for a node that lists none.
 */
export const LeanStatements = ({ properties }: { properties: Record<string, unknown> | undefined }) => {
  const statements = leanStatementsOf(properties);
  if (statements.length === 0) return null;
  return (
    <div className="space-y-1" aria-label="Lean statements">
      <h5 className="text-caption text-muted-foreground">Lean statements ({statements.length})</h5>
      <ul className="space-y-0.5">
        {statements.map((statement) => (
          <li key={statement.decl} className="flex items-baseline gap-2 text-caption">
            <a
              href={statement.docsUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => {
                event.preventDefault();
                openAddress(statement.docsUrl);
              }}
              className="flex min-w-0 items-center gap-1 truncate text-foreground hover:underline"
              title="Opens in the Mathlib docs"
            >
              <span className="truncate font-mono">{statement.decl}</span>
              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
            </a>
            {statement.leanKind && <span className="text-muted-foreground">{statement.leanKind}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
};
