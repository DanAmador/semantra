import { Wrench } from "lucide-react";

import { CAPABILITIES, type Capability } from "./capabilities";
import { CAPABILITY_WORDS, LIBRARY_COPY } from "./libraryCopy";

import type { ConnectorTool } from "@/entities/query/model/connectorEntries";
import { cn } from "@/shared/lib/utils";

const SUBHEAD = "font-mono text-2xs uppercase tracking-[0.08em] text-muted-foreground";
const CHIP = "rounded-md border border-border px-1.5 py-px font-mono text-xs leading-4 text-foreground";

/**
 * Capabilities as chips, in the order they read; a Tool a Connector adds is a chip of its own. On a
 * library entry's closed row, and in a Dataset's pane.
 */
export const CapabilityChips = ({
  label,
  capabilities,
  tools = [],
  className,
}: {
  /** The list's name: "What it can do". */
  label: string;
  capabilities: readonly Capability[];
  tools?: readonly ConnectorTool[];
  className?: string;
}) => (
  <ul aria-label={label} className={cn("flex flex-wrap gap-1", className)}>
    {CAPABILITIES.filter((capability) => capabilities.includes(capability)).map((capability) => (
      <li key={capability} className={CHIP}>
        {CAPABILITY_WORDS[capability].word}
      </li>
    ))}
    {tools.map((tool) => (
      <li key={tool.name} className={cn(CHIP, "inline-flex items-center gap-1 border-foreground/40")}>
        <Wrench aria-hidden="true" className="h-2.5 w-2.5" /> {tool.name}
      </li>
    ))}
  </ul>
);

/**
 * An entry's Capabilities spelled out (#195): each one it has with what it does, a Tool it adds on
 * a row of its own, and the ones it lacks struck through, with the reason.
 */
export const CapabilityList = ({
  capabilities,
  reads,
  tools,
  notOffered,
  headingLevel = 4,
}: {
  capabilities: readonly Capability[];
  /** Whether the entry reads files, or fetches: a Capability's sentence is the one true of how it works. */
  reads: boolean;
  tools: readonly ConnectorTool[];
  /** Why the missing ones are missing. */
  notOffered: string;
  /** Its heading's level: under the drawer pane's name (4), or a page's title (2, a Connector's page, #201). */
  headingLevel?: 2 | 3 | 4;
}) => {
  const missing = CAPABILITIES.filter((capability) => !capabilities.includes(capability));
  const way = reads ? "reads" : "fetches";
  const Heading = `h${headingLevel}` as const;
  return (
    <section data-capabilities="">
      <Heading className={cn(SUBHEAD, "mb-1.5")}>
        {LIBRARY_COPY.canDo}
      </Heading>
      <ul className="grid gap-y-1">
        {CAPABILITIES.filter((capability) => capabilities.includes(capability)).map((capability) => (
          <li
            key={capability}
            data-capability={capability}
            className="grid grid-cols-[4.25rem_minmax(0,1fr)] items-baseline gap-2 text-caption leading-snug"
          >
            <span className={cn(CHIP, "justify-self-start")}>{CAPABILITY_WORDS[capability].word}</span>
            <span className="text-muted-foreground">{CAPABILITY_WORDS[capability].says[way]}</span>
          </li>
        ))}
        {tools.map((tool) => (
          <li
            key={tool.name}
            data-tool={tool.name}
            className="grid grid-cols-[4.25rem_minmax(0,1fr)] items-baseline gap-2 text-caption leading-snug"
          >
            <span className="inline-flex items-center gap-1 justify-self-start text-xs font-medium text-foreground">
              <Wrench aria-hidden="true" className="h-3 w-3" /> {LIBRARY_COPY.tool}
            </span>
            <span className="text-muted-foreground">
              <span className="font-medium text-foreground">{tool.name}.</span> {tool.says}
            </span>
          </li>
        ))}
      </ul>
      {missing.length > 0 ? (
        <p data-not-offered="" className="mt-1.5 text-caption leading-snug text-muted-foreground">
          <span className="mr-1 inline-flex flex-wrap gap-1 align-[1px]">
            {missing.map((capability) => (
              <s
                key={capability}
                data-capability={capability}
                className="rounded-md border border-dashed border-input px-1.5 py-px font-mono text-xs leading-4 text-muted-foreground decoration-muted-foreground/60"
              >
                {CAPABILITY_WORDS[capability].word}
              </s>
            ))}
          </span>
          {notOffered}
        </p>
      ) : null}
    </section>
  );
};
