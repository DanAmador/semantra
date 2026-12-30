import { ChevronDown, Group as GroupIcon } from "lucide-react";
import { useId, useMemo, useState } from "react";

import { meaningOnButton, pickGroupingKey, toggleGrouping } from "./groupToggle";
import { Row } from "./MenuRow";
import { TerritoryReachRow } from "./TerritoryReachRow";
import { useToolbarFit } from "./toolbarFit";
import { TOOLBAR_BUTTON_CLASS, TOOLBAR_ICON_BUTTON_CLASS, TOOLBAR_PRESSED_CLASS } from "./toolbarStyles";

import { liveGroupingLine } from "@/entities/query/command/groupingCommands";
import type { GroupingSpec } from "@/entities/query/model/grouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useGroupingKeyVocabulary } from "@/features/scene/derivation/groupings/useGroupingKeyVocabulary";
import { useNoteGroupsRequestStore } from "@/features/scene/query-explorer/noteGroupsRequest";
import { groupingKeyWord } from "@/features/shell/console/groupingKeyLabels";
import { GroupingKeyWords } from "@/features/shell/console/GroupingKeyWords";
import { GroupingSwitches } from "@/features/shell/console/GroupingSwitches";
import { GroupKeyPicker } from "@/features/shell/console/GroupKeyPicker";
import { useSceneFit } from "@/features/shell/zones/sceneFit";
import { tourAnchorProps } from "@/features/tour/tourAnchors";
import { useIsPhone } from "@/shared/hooks/useIsPhone";
import { cn } from "@/shared/lib/utils";
import { Button, Popover, PopoverContent, PopoverTrigger, Switch } from "@/shared/ui";

/** The key list before there is a Group by: no key chosen yet. */
const NO_KEYS: GroupingSpec = { keys: [] };

/**
 * The toolbar's Group control (#151), before Blueprint and View: a click turns the live Group by on
 * or off, and the chevron's menu is where the Grouping is changed (scene-chrome R27). With no live
 * Group by yet it holds the key menu (`GroupKeyPicker`) to start one with. With one it shows the
 * line's key words (`GroupingKeyWords`: "Group by [key ▾] then [+]", each key a `GroupKeyMenu`), then
 * its properties: Arrange, Outline, Colour nodes while it outlines (`GroupingSwitches`) and the
 * territory reach. The Filters card's Groups tab only lists and hides the Groups. Both act on
 * `liveGroupingLine`: the one live Group by (`groupToggle.ts`), the same line the palette writes,
 * so they always agree. Never folds into the overflow (spec R3).
 *
 * Grouped by meaning instead, the button stands for that, and the menu is the key list again with
 * Meaning ticked and its number of groups: none of the line's properties apply.
 *
 * Below `splitGroup` (18 rem), or on a phone, it is one button, "Group", pressed while the Group by is on, that
 * opens the same menu; the menu then starts with a "Group" switch, the toggle the split form has as
 * its own button. The word (with the key) shows from `labels`.
 */
export const GroupControl = () => {
  const [open, setOpen] = useState(false);
  const fit = useToolbarFit();
  const { splitGroup: roomToSplit } = useSceneFit();
  const phone = useIsPhone();
  // ponytail: a phone takes the one-button form (ticket semantra/scene-ux/100): the split pair is 26 and 16 px
  // wide and has no room to grow to 40 px each (`chromeBudget.test.ts`); the menu's Group switch turns it on or off.
  const splitGroup = roomToSplit && !phone;
  const queries = useNamedQueryStore((state) => state.queries);
  const vocabulary = useGroupingKeyVocabulary();
  const line = useMemo(() => liveGroupingLine(queries), [queries]);
  const resumeId = useNoteGroupsRequestStore((state) => state.resumeId);
  const meaning = useMemo(() => meaningOnButton(queries, resumeId), [queries, resumeId]);
  const shown = meaning ?? line;
  const on = shown !== null && shown.enabled !== false;
  const currentKey = line?.producer.keys[0];
  const label = meaning ? "Group · meaning" : currentKey ? `Group · ${groupingKeyWord(currentKey)}` : "Group";
  const switchId = useId();

  const menu = (
    <PopoverContent
      align="start"
      sideOffset={8}
      aria-label="Grouping options"
      className="w-72 border-white/15 bg-slate-900/95 p-1.5 text-slate-100 backdrop-blur-sm"
    >
      {splitGroup ? null : (
        <div className="px-1 pb-1">
          <Row label="Group" htmlFor={switchId}>
            <Switch id={switchId} checked={on} onCheckedChange={() => toggleGrouping(vocabulary)} />
          </Row>
        </div>
      )}
      {line && !meaning ? (
        <div className="px-2 py-1.5">
          <GroupingKeyWords line={line} className="text-caption" variant={phone ? "phone" : "desktop"} />
        </div>
      ) : (
        <GroupKeyPicker spec={NO_KEYS} slot={0} title="Group by" onPick={pickGroupingKey} />
      )}
      {line && !meaning ? (
        <section
          aria-label="Grouping properties"
          className="mt-1 flex flex-col gap-1.5 border-t border-white/10 pb-1 pt-2"
        >
          <div className="flex flex-wrap items-center gap-1.5 px-2">
            <GroupingSwitches line={line} variant={phone ? "phone" : "desktop"} />
          </div>
          <TerritoryReachRow />
        </section>
      ) : null}
    </PopoverContent>
  );

  if (!splitGroup) {
    return (
      <div className="flex items-center" {...tourAnchorProps("group-control")}>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={on}
              aria-haspopup="dialog"
              aria-label="Group"
              aria-keyshortcuts="G"
              title="Group by, Arrange, Outline and Colour nodes (G turns the Grouping on or off)"
              className={cn(TOOLBAR_ICON_BUTTON_CLASS, on && TOOLBAR_PRESSED_CLASS)}
            >
              <GroupIcon className="h-3.5 w-3.5" />
            </Button>
          </PopoverTrigger>
          {menu}
        </Popover>
      </div>
    );
  }

  return (
    <div className="flex items-center" {...tourAnchorProps("group-control")}>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => toggleGrouping(vocabulary)}
        aria-pressed={on}
        aria-label="Group on or off"
        aria-keyshortcuts="G"
        title="Turn the Grouping on or off (G)"
        className={cn(TOOLBAR_BUTTON_CLASS, "gap-1.5 rounded-r-none px-2", on && TOOLBAR_PRESSED_CLASS)}
      >
        <GroupIcon className="h-3.5 w-3.5" />
        <span className={fit.labelClass}>{label}</span>
      </Button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Grouping options"
            title="Group by, Arrange, Outline and Colour nodes"
            className={cn(
              TOOLBAR_BUTTON_CLASS,
              "w-5 rounded-l-none border-l border-white/10 px-0",
              on && TOOLBAR_PRESSED_CLASS
            )}
          >
            <ChevronDown className="h-3 w-3" />
          </Button>
        </PopoverTrigger>
        {menu}
      </Popover>
    </div>
  );
};
