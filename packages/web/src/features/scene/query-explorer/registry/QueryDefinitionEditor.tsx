import { useMemo, useState } from "react";

import { producerFromCommands } from "../builder/producerFromCommand";
import { serializeProducer } from "../builder/serializeProducer";
import { useComposedQuery } from "../builder/useComposedQuery";
import { QueryComposer } from "../composer/QueryComposer";

import type { QueryListItem } from "./useQueryRegistry";

import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { clampNoteGroupCount, isNoteGroupsQuery, MAX_NOTE_GROUPS, MIN_NOTE_GROUPS, type NoteGroupsQuery } from "@/entities/query/model/noteGroups";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { setNoteGroupCount } from "@/features/scene/query-explorer/groupByMeaning";
import { errorMessage } from "@/shared/lib/errors";
import { Input } from "@/shared/ui/primitives/input";

/** "Group by meaning" is one number: a new one sorts the notes again at once. */
const NoteGroupCountEditor = ({ query }: { query: NoteGroupsQuery }) => (
  <label className="flex items-center gap-2 text-xs text-foreground">
    Groups
    <Input
      key={query.producer.count}
      type="number"
      min={MIN_NOTE_GROUPS}
      max={MAX_NOTE_GROUPS}
      defaultValue={query.producer.count}
      className="h-7 w-16 text-xs"
      onBlur={(event) => {
        const typed = event.target.valueAsNumber;
        const count = Number.isFinite(typed) ? clampNoteGroupCount(typed) : query.producer.count;
        event.target.value = String(count);
        if (count !== query.producer.count) void setNoteGroupCount(query, count);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  </label>
);

/** The editor reuses the canonical composer parser/serializer; it does not own a form-only definition path. */
export const QueryDefinitionEditor = ({ item }: { item: QueryListItem }) => {
  const query = useNamedQueryStore((state) => state.queries.find((candidate) => candidate.id === item.id));
  const { namedQueries, handleForResultId } = useComposedQuery();
  const [saveError, setSaveError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const initialValue = useMemo(() => query ? serializeProducer(query.producer, handleForResultId) : "", [query, handleForResultId]);
  if (!query) return <p className="text-xs text-slate-500">This appearance binding has no independently editable definition.</p>;
  if (isNoteGroupsQuery(query)) return <NoteGroupCountEditor query={query} />;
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
