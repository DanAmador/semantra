import { blueprintToRdfXml, blueprintToTurtle } from "@semantra/core";
import { Download } from "lucide-react";
import { toast } from "sonner";

import { LENS_COPY } from "./lensCopy";

import { getDatasetBlueprint } from "@/entities/blueprint/datasetBlueprint";
import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/shared/ui/primitives/dropdown-menu";

const FORMATS = [
  { label: LENS_COPY.exportTurtle, extension: "ttl", type: "text/turtle", write: blueprintToTurtle },
  { label: LENS_COPY.exportRdfXml, extension: "owl", type: "application/rdf+xml", write: blueprintToRdfXml },
] as const;

/** A file name from the Dataset's name: its own extension (engine.json) goes, characters a file system refuses become dashes. */
const fileStem = (name: string): string =>
  name.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[\\/:*?"<>|]+/g, "-").trim() || "blueprint";

const save = (text: string, type: string, fileName: string) => {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // The browser has what it needs once the save starts.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

/**
 * "Export as RDF" on the Blueprint: each Dataset's Blueprint, read through the one door
 * (`getDatasetBlueprint`), written as Turtle or RDF/XML with Wikidata's own addresses where it
 * has them. The Blueprint only; the Dataset's nodes are not exported.
 */
export const ExportRdfMenu = ({ datasets }: { datasets: readonly { sourceId: string; name: string }[] }) => {
  if (datasets.length === 0) return null;
  const exportAs = (format: (typeof FORMATS)[number], dataset: { sourceId: string; name: string }) => {
    const blueprint = getDatasetBlueprint(dataset.sourceId);
    if (!blueprint) {
      toast.error(fillMessage(LENS_COPY.exportFailed, { name: dataset.name }));
      return;
    }
    try {
      save(format.write(blueprint, { datasetName: dataset.name }), format.type, `${fileStem(dataset.name)}.${format.extension}`);
    } catch {
      toast.error(fillMessage(LENS_COPY.exportFailed, { name: dataset.name }));
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="pointer-events-auto inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card/90 px-2.5 text-caption text-muted-foreground shadow-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:h-9"
        >
          <Download aria-hidden="true" className="h-3.5 w-3.5" />
          {LENS_COPY.exportRdf}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {datasets.map((dataset) => (
          <div key={dataset.sourceId} role="group" aria-label={dataset.name}>
            <DropdownMenuLabel>{dataset.name}</DropdownMenuLabel>
            {FORMATS.map((format) => (
              <DropdownMenuItem key={format.extension} onSelect={() => exportAs(format, dataset)}>
                {format.label}
              </DropdownMenuItem>
            ))}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
