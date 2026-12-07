import { useMemo, useState } from "react";

import { producerFromCommands } from "../builder/producerFromCommand";
import { serializeProducer } from "../builder/serializeProducer";
import { useComposedQuery } from "../builder/useComposedQuery";
import { QueryComposer } from "../composer/QueryComposer";

import type { QueryListItem } from "./useQueryRegistry";

import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { errorMessage } from "@/shared/lib/errors";

/** The editor reuses the canonical composer parser/serializer; it does not own a form-only definition path. */
export const QueryDefinitionEditor = ({ item }: { item: QueryListItem }) => {
  const query = useNamedQueryStore((state) => state.queries.find((candidate) => candidate.id === item.id));
  const { namedQueries, handleForResultId } = useComposedQuery();
  const [saveError, setSaveError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const initialValue = useMemo(() => query ? serializeProducer(query.producer, handleForResultId) : "", [query, handleForResultId]);
  if (!query) return <p className="text-xs text-slate-500">This appearance binding has no independently editable definition.</p>;
  return <div className="space-y-1.5">
    <QueryComposer
      key={`${query.id}:${initialValue}`}
      initialValue={initialValue}
      namedQueries={namedQueries.filter((candidate) => candidate.id !== query.id)}
      clearOnRun={false}
      selectorOnly
      runLabel={saving ? "Saving…" : "Save and rerun"}
      onRun={(commands) => {
        if (saving) return;
        const producer = producerFromCommands(commands);
        if (!producer) return;
        setSaving(true);
        setSaveError(undefined);
        void runQueryCommand({ family: "traversal", kind: "editNamed", query: { ...query, producer } })
          .catch((error: unknown) => setSaveError(errorMessage(error, "Could not save query.")))
          .finally(() => setSaving(false));
      }}
    />
    {saveError && <p role="alert" className="text-[10px] text-rose-300">{saveError}</p>}
  </div>;
};
