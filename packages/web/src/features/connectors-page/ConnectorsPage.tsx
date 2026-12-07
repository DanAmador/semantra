import { useId, useRef } from "react";

import { ConnectorCard } from "./ConnectorCard";
import { CONNECTORS_COPY } from "./connectorsCopy";
import { useConnectorsLibrary } from "./useConnectorsLibrary";
import { CONNECTORS_BACK_FOCUS, useTitleFocusOnOpen } from "./useTitleFocusOnOpen";

import { GROUP_WORDS, LIBRARY_COPY } from "@/features/datasets/library/libraryCopy";
import type { LibraryGroup } from "@/features/datasets/library/libraryEntries";
import { Workbench } from "@/features/shell/workbench/Workbench";

/** One group of the library, as a heading and a grid of cards. */
const Group = ({ group }: { group: LibraryGroup }) => {
  const headingId = useId();
  const words = GROUP_WORDS[group.id];
  return (
    <section aria-labelledby={headingId} data-connectors-group={group.id} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h2 id={headingId} className="font-serif text-2xl font-normal leading-tight">
          {words.title}
        </h2>
        <p className="text-sm text-muted-foreground">{words.says}</p>
      </div>
      {group.entries.length === 0 ? (
        <p className="max-w-xl text-sm text-muted-foreground">{LIBRARY_COPY.noMappings}</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {group.entries.map((entry) => (
            <ConnectorCard key={entry.id} entry={entry} />
          ))}
        </ul>
      )}
    </section>
  );
};

/**
 * The Connectors page at `/connectors` (#201): every Connector in the Connector library, without
 * adding anything, each as a card whose face is its Blueprint (the library prototype's variant C),
 * on the app's page layout. The groups are the drawer's Library face's (Official, Private, Pro
 * connectors, Your mappings), so a private Connector that is not available here has no card; the
 * community half joins after launch. Each card goes to its Connector's own page.
 *
 * Public, and with no Scene: neither this module nor anything it imports loads the Scene's code
 * (`PAGES_WITHOUT_SCENE`). What a Connector can do is read from what its code connector declares
 * (`pageCapabilities`), and Your mappings from this browser (`useConnectorsLibrary`).
 */
export const ConnectorsPage = () => {
  const { groups } = useConnectorsLibrary();
  const titleRef = useRef<HTMLHeadingElement>(null);
  useTitleFocusOnOpen("connectors");
  return (
    <Workbench
      title={CONNECTORS_COPY.title}
      description={CONNECTORS_COPY.description}
      titleRef={titleRef}
      width="wide"
      backFocus={CONNECTORS_BACK_FOCUS}
    >
      <div data-connectors-page="" className="flex flex-col gap-10">
        {groups.map((group) => (
          <Group key={group.id} group={group} />
        ))}
      </div>
    </Workbench>
  );
};
