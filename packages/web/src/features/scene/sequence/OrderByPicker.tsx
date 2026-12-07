import { useMemo, useState } from "react";

import { orderableFields, orderTimelineByField } from "./orderByField";

import type { GroupingKey } from "@/entities/query/model/grouping";
import { GroupKeyPicker } from "@/features/shell/console/GroupKeyPicker";

/** Visible copy, so no em dashes. */
export const ORDER_BY_COPY = {
  button: "Order by",
  title: "Order by",
  none: "Nothing in the Scene has a value to order by.",
} as const;

/**
 * The field picker behind Order by, in the Timeline Panel's header and the toolbar's Order by control:
 * `GroupKeyPicker` over the fields some node has a value for. A pick makes the Timeline the way the
 * palette's `order by` does (`orderTimelineByField`) and calls `onDone`; a refusal shows its words
 * under the list and keeps the picker open.
 */
export const OrderByPicker = ({ onDone }: { onDone: () => void }) => {
  const fields = useMemo(() => orderableFields(), []);
  const [message, setMessage] = useState<string | null>(null);
  if (fields.length === 0) {
    return (
      <p role="status" className="px-2.5 py-2 text-[12.5px] text-muted-foreground">
        {ORDER_BY_COPY.none}
      </p>
    );
  }
  const distinct = new Map(fields.map(({ field, distinct: count }) => [field, count]));
  const pick = (key: GroupingKey) => {
    if (key.kind !== "field") return;
    const result = orderTimelineByField(key.field);
    if (result.ok) onDone();
    else setMessage(result.message);
  };
  return (
    <>
      <GroupKeyPicker
        spec={{ keys: [] }}
        slot={0}
        title={ORDER_BY_COPY.title}
        noun="field"
        choices={fields.map(({ field }) => ({
          key: { kind: "field", field },
          label: field,
          hint: "",
        }))}
        describe={(key) => {
          const count = key.kind === "field" ? (distinct.get(key.field) ?? 0) : 0;
          return `${count} ${count === 1 ? "value" : "values"}`;
        }}
        onPick={pick}
      />
      {message ? (
        <p role="alert" className="px-2.5 py-2 text-[12.5px] text-destructive">
          {message}
        </p>
      ) : null}
    </>
  );
};
