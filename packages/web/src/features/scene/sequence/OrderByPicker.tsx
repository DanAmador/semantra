import { X } from "lucide-react";
import { useMemo, useState } from "react";

import { orderableFields, orderTimelineByField, stopOrdering } from "./orderByField";

import type { GroupingKey } from "@/entities/query/model/grouping";
import { activeSequenceOf, useSequenceStore } from "@/entities/query/store/sequenceStore";
import { GroupKeyPicker, KEY_ROW } from "@/features/shell/console/GroupKeyPicker";
import { cn } from "@/shared/lib/utils";

/** Visible copy, so no em dashes. */
export const ORDER_BY_COPY = {
  button: "Order by",
  title: "Order by",
  stop: "Stop ordering",
  none: "Nothing in the Scene has a value to order by.",
} as const;

/**
 * The field picker behind Order by, in the Timeline Panel's header and the toolbar's Order by control:
 * `GroupKeyPicker` over the fields some node has a value for. While an order is on, Stop ordering sits
 * at the top. A pick makes the Timeline the way the palette's `order by` does (`orderTimelineByField`)
 * and calls `onDone`; a refusal shows its words under the list and keeps the picker open.
 */
export const OrderByPicker = ({ onDone }: { onDone: () => void }) => {
  const fields = useMemo(() => orderableFields(), []);
  const activeField = useSequenceStore((state) => activeSequenceOf(state)?.order?.orderBy);
  const [message, setMessage] = useState<string | null>(null);
  const stopRow = activeField ? (
    <div className="mb-1 border-b border-border pb-1">
      <button
        type="button"
        onClick={() => {
          stopOrdering();
          onDone();
        }}
        className={cn(KEY_ROW, "w-full text-sm font-medium text-foreground")}
      >
        <span className="flex items-center gap-2">
          <X aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          {ORDER_BY_COPY.stop}
        </span>
      </button>
    </div>
  ) : null;

  if (fields.length === 0) {
    return (
      <>
        {stopRow}
        <p role="status" className="px-2.5 py-2 text-[12.5px] text-muted-foreground">
          {ORDER_BY_COPY.none}
        </p>
      </>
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
      {stopRow}
      <GroupKeyPicker
        spec={{ keys: activeField ? [{ kind: "field", field: activeField }] : [] }}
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
