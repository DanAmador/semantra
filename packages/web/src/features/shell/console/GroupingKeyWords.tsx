import { ChevronDown, Plus, X } from "lucide-react";

import { groupingKeyWord } from "./groupingKeyLabels";
import { editGroupingKeys, keysWithout, keysWithSlot } from "./groupingLineEdit";
import { GroupKeyMenu } from "./GroupKeyMenu";

import type { GroupingQuery } from "@/entities/query/command/groupingCommands";
import type { GroupingSpec } from "@/entities/query/model/grouping";
import { cn } from "@/shared/lib/utils";

/**
 * The line offers "+ then" up to two keys, as the prototype does: a third level reads as noise on
 * one line. The typed grammar still takes more, and the line shows every key it has.
 */
const MAX_KEYS_ON_LINE = 2;

export const specOfLine = (line: GroupingQuery): GroupingSpec => ({
  keys: line.producer.keys,
  ...(line.producer.scope ? { scope: line.producer.scope } : {}),
});

const TOKEN =
  "inline-flex items-center gap-1 rounded-[7px] border border-border bg-card px-2 text-sm font-semibold text-primary transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const ADD_TOKEN =
  "inline-flex items-center gap-1 rounded-[7px] border border-dashed border-border bg-transparent px-2 text-sm font-medium text-muted-foreground transition-colors hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const REMOVE_KEY =
  "-ml-0.5 inline-flex shrink-0 items-center justify-center rounded-[7px] text-muted-foreground transition-colors hover:bg-primary/[0.06] hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Desktop sizes as before; a phone gets the 44px touch floor on each chip and the remove cross. */
const SIZE = {
  desktop: { token: "h-7", remove: "h-6 w-6" },
  phone: { token: "h-[44px]", remove: "h-[44px] w-[44px]" },
} as const;

/**
 * A Grouping line's key words, which you click to change (#129): "Group by [folder ▾] then
 * [community ▾] ✕ [+ then]". A pick edits the line in place (`groupingLineEdit.ts`). Shown in the
 * toolbar's Group menu (scene-chrome R27), bound to the live Group by.
 */
export const GroupingKeyWords = ({
  line,
  className,
  variant = "desktop",
}: {
  line: GroupingQuery;
  className?: string;
  variant?: "desktop" | "phone";
}) => {
  const spec = specOfLine(line);
  const size = SIZE[variant];
  return (
    <span className={cn("flex min-w-0 flex-wrap items-center gap-[5px] text-base", className)}>
      <span className="whitespace-nowrap text-muted-foreground">Group by</span>
      {spec.keys.map((key, slot) => {
        const word = groupingKeyWord(key);
        return (
          <span key={`${slot}:${word}`} className="contents">
            {slot > 0 ? <span className="text-muted-foreground">then</span> : null}
            <GroupKeyMenu
              spec={spec}
              slot={slot}
              title={slot === 0 ? "Group by" : "Then by"}
              triggerLabel={slot === 0 ? `Group by key: ${word}` : `Then by key: ${word}`}
              triggerClassName={cn(TOKEN, size.token)}
              trigger={
                <>
                  {/* A long key is cut short so any key stays on the line. */}
                  <span className="max-w-[16rem] truncate">{word}</span>
                  <ChevronDown aria-hidden className="h-3 w-3 shrink-0" />
                </>
              }
              onPick={(picked) => editGroupingKeys(line.id, keysWithSlot(spec.keys, slot, picked))}
            />
            {slot > 0 ? (
              <button
                type="button"
                aria-label={`Remove the key ${word}`}
                onClick={() => editGroupingKeys(line.id, keysWithout(spec.keys, slot))}
                className={cn(REMOVE_KEY, size.remove)}
              >
                <X aria-hidden className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </span>
        );
      })}
      {spec.keys.length < MAX_KEYS_ON_LINE ? (
        <GroupKeyMenu
          spec={spec}
          slot={spec.keys.length}
          title="Then by"
          triggerLabel="Add a key to nest by"
          triggerClassName={cn(ADD_TOKEN, size.token)}
          trigger={
            <>
              <Plus aria-hidden className="h-3 w-3" />
              then
            </>
          }
          onPick={(picked) => editGroupingKeys(line.id, keysWithSlot(spec.keys, spec.keys.length, picked))}
        />
      ) : null}
    </span>
  );
};
