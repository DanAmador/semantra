import { useMemo } from "react";

import { LIBRARY_COPY } from "./libraryCopy";
import { entryReadyMapping, type LibraryEntry } from "./libraryEntries";
import { readyMappingSentences } from "./readyMappingSentences";

import { ReadOnlySentence } from "@/features/datasets/mapping/SentenceChips";
import { cn } from "@/shared/lib/utils";

const SUBHEAD = "font-mono text-2xs uppercase tracking-[0.08em] text-muted-foreground";

/**
 * How an entry reads a file (#195): the shape its files must have, then its Ready mapping as the
 * Mapping panel's sentences, read only. A mapping is corrected through a Dataset that was read with
 * it, never here. A Connector that fetches has no Mapping, and says so.
 */
export const EntrySentences = ({
  entry,
  headingLevel = 4,
  defaultOpen,
}: {
  entry: LibraryEntry;
  /** Its headings' level: under the drawer pane's name (4), or a page's title (2, a Connector's page, #201). */
  headingLevel?: 2 | 3 | 4;
  /** Open as it is drawn: a Connector's page shows its sentences (#201). Default: open for one of Your mappings only. */
  defaultOpen?: boolean;
}) => {
  const ready = entryReadyMapping(entry);
  const sentences = useMemo(() => (ready ? readyMappingSentences(ready) : null), [ready]);
  const Heading = `h${headingLevel}` as const;
  const Subheading = `h${headingLevel + 1}` as "h3" | "h4" | "h5";
  if (!sentences) {
    return (
      <section data-entry-sentences="fetches">
        <Heading className={cn(SUBHEAD, "mb-1")}>
          {LIBRARY_COPY.howItFetches}
        </Heading>
        <p className="text-caption leading-snug text-muted-foreground">{LIBRARY_COPY.fetchesSays}</p>
      </section>
    );
  }
  return (
    // Your own sentences are what you came for; a Connector's are there when asked for.
    <details open={defaultOpen ?? entry.type === "mapping"} data-entry-sentences="reads" className="group/reads">
      <summary
        className={cn(
          SUBHEAD,
          "flex cursor-pointer list-none items-center gap-1.5 rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden",
        )}
      >
        <span aria-hidden="true" className="inline-block transition-transform group-open/reads:rotate-90">
          ›
        </span>
        {entry.type === "mapping" ? LIBRARY_COPY.itsSentences : LIBRARY_COPY.howItReads}
      </summary>
      <div className="mt-2 flex flex-col gap-2.5">
        <ul className="flex flex-col gap-1">
          {sentences.files.map((file, index) => (
            <li key={index} className="rounded-[7px] border border-border bg-card px-2.5 py-1.5">
              {file.label ? <span className="block font-mono text-xs text-muted-foreground">{file.label}</span> : null}
              <ReadOnlySentence segments={file.fits} className="text-caption leading-6 text-muted-foreground" />
            </li>
          ))}
        </ul>
        <ul className="flex flex-col gap-1.5">
          {sentences.kinds.map((kind) => (
            <li key={kind.name} data-kind={kind.name}>
              <div className="flex items-baseline gap-2">
                <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-foreground/40" />
                <span className="font-serif text-base text-foreground">{kind.name}</span>
              </div>
              <div className="pl-4">
                {kind.lines.map((line, index) => (
                  <ReadOnlySentence key={index} segments={line} />
                ))}
              </div>
            </li>
          ))}
        </ul>
        {sentences.relations.length > 0 ? (
          <section>
            <Subheading className={cn(SUBHEAD, "mb-1")}>{LIBRARY_COPY.relations}</Subheading>
            <ul className="flex flex-col gap-0.5">
              {sentences.relations.map((relation) => (
                <li key={relation.key} data-relation={relation.key}>
                  <ReadOnlySentence segments={relation.sentence} />
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </details>
  );
};
