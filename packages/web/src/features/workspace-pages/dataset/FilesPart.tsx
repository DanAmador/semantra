import { Download, FileJson } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { writtenFile, writtenSize } from "./fileTextRunner";
import type { WrittenSize } from "./fileTextTasks";
import { CHUNK_SIZE, linesIn, textChunks, type TextChunk, type TextChunks } from "./jsonText";

import type { ImportedDataset } from "@/entities/query/lib/importedConnector/datasetGraph";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import type { SizedGraphFile } from "@/entities/query/lib/importedConnector/readTasks";
import { fillMessage, fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import { fileContributions, fileReading } from "@/features/datasets/model/fileContributions";
import { DATASET_PAGE_COPY } from "@/features/workspace-pages/datasetPageCopy";
import type { DatasetCardModel } from "@/features/workspace-pages/overview/overviewModel";
import { isProEnabled } from "@/shared/config/pro";
import { formatFileSize } from "@/shared/lib/formatting";
import { cn } from "@/shared/lib/utils";
import { ScrollRegion } from "@/shared/ui/EscapeFrame";
import { Button } from "@/shared/ui/primitives/button";
import { Card } from "@/shared/ui/primitives/card";

const COPY = DATASET_PAGE_COPY.files;
const SUBHEAD = "font-mono text-2xs uppercase tracking-[0.08em] text-muted-foreground";
const CODE = "rounded bg-muted px-1 font-mono text-xs text-foreground";
const listFormat = new Intl.ListFormat("en", { type: "conjunction", style: "narrow" });

/** "64 KB": the size of one chunk, as the button and the viewer's head say it. */
const CHUNK_WORDS = formatFileSize(CHUNK_SIZE) ?? "";

/**
 * Each file's chunks as its viewer has shown them, kept while the Dataset holds the file: a viewer
 * mounted again (Files, then Records, then Files) shows what it showed, and the writer is never
 * asked for a chunk twice, however often React renders.
 */
const shownChunks = new WeakMap<object, { reader: TextChunks; chunks: TextChunk[] }>();

/** The file's first `count` chunks, written as far as they reach and no further. */
const chunksOf = (file: SizedGraphFile, count: number): TextChunk[] => {
  let entry = shownChunks.get(file);
  if (!entry) {
    entry = { reader: textChunks(file.json), chunks: [] };
    shownChunks.set(file, entry);
  }
  while (entry.chunks.length < count && entry.chunks.at(-1)?.last !== true) {
    const next = entry.reader.next();
    if (!next) break;
    entry.chunks.push(next);
  }
  return entry.chunks.slice(0, count);
};

/** How many chunks a file's viewer shows, kept with the file for the same reason. */
const chunkCounts = new WeakMap<object, number>();

/** The file written out again, measured: on its way, measured, or not to be measured. */
type Measure = { state: "measuring" } | { state: "measured"; size: WrittenSize } | { state: "failed" };

/**
 * The file written out again whole, measured off the main thread (`writtenSize`): its size and
 * lines once the Worker has them. One that could not be measured says so where the size would be.
 */
const useWrittenSize = (file: SizedGraphFile): Measure => {
  const [measure, setMeasure] = useState<{ file: SizedGraphFile; measure: Measure } | null>(null);
  useEffect(() => {
    let live = true;
    writtenSize(file).then(
      (size) => {
        if (live) setMeasure({ file, measure: { state: "measured", size } });
      },
      () => {
        if (live) setMeasure({ file, measure: { state: "failed" } });
      },
    );
    return () => {
      live = false;
    };
  }, [file]);
  return measure?.file === file ? measure.measure : { state: "measuring" };
};

/** Saves the file written out again under its own name: written for the save, and let go after. */
const download = async (file: SizedGraphFile) => {
  try {
    const blob = await writtenFile(file);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    document.body.append(link);
    link.click();
    link.remove();
    // The browser has what it needs once the save starts.
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    toast.error(fillMessage(COPY.downloadFailed, { name: file.name }));
  }
};

/** The two honest notes (#203 ruling 12), said once over the files. */
const FilesNote = ({ bundled }: { bundled: boolean }) => (
  <div
    data-files-note=""
    className="flex flex-col gap-2.5 rounded-xl border border-dashed border-border px-4 py-3.5 text-sm leading-relaxed text-muted-foreground sm:px-5"
  >
    <p>
      <span className="font-medium text-foreground">{COPY.asReadLead}</span> {COPY.asRead}
    </p>
    <p>
      <span className="font-medium text-foreground">{bundled ? COPY.bundledLead : COPY.goneLead}</span>{" "}
      {bundled ? COPY.bundled : isProEnabled() ? COPY.gone : COPY.goneFree}
    </p>
  </div>
);

/** A file's facts: its name and sizes, what it gave, what each top-level key became, and what was left out. */
const FileFacts = ({
  dataset,
  file,
  index,
  gave,
  bundled,
  measure,
}: {
  dataset: ImportedDataset;
  file: SizedGraphFile;
  index: number;
  gave: string;
  bundled: boolean;
  measure: Measure;
}) => {
  const reading = useMemo(() => fileReading(dataset, index), [dataset, index]);
  const dropped = file.bytes === undefined ? null : formatFileSize(file.bytes);
  const sizes = [
    ...(dropped ? [fillMessage(COPY.asDropped, { size: dropped })] : []),
    ...(measure.state === "measured"
      ? [
          fillMessage(COPY.writtenOut, { size: formatFileSize(measure.size.bytes) ?? "" }),
          fillPlural(COPY.lineCount, measure.size.lines),
        ]
      : [measure.state === "failed" ? COPY.measureFailed : COPY.measuring]),
  ];
  const { listsOfLists, hidden } = reading.leftOut;
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div className="flex min-w-0 items-start gap-2.5">
        <FileJson aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <h2 className="break-all font-mono text-sm font-normal text-foreground">{file.name}</h2>
          <p data-file-sizes="" className="font-mono text-xs text-muted-foreground">
            {sizes.join(" · ")}
          </p>
        </div>
        {bundled ? (
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">{COPY.bundledTag}</span>
        ) : null}
      </div>
      <p data-file-gave="" className="text-sm leading-snug text-foreground">
        <span className="text-muted-foreground">{COPY.gaveLead}</span> {gave}
      </p>
      {reading.keys.length > 0 ? (
        <table data-file-keys="" className="w-full text-caption">
          <caption className={cn(SUBHEAD, "mb-1 text-left")}>{COPY.keys}</caption>
          <thead className="sr-only">
            <tr>
              <th scope="col">{COPY.key}</th>
              <th scope="col">{COPY.holds}</th>
              <th scope="col">{COPY.became}</th>
            </tr>
          </thead>
          <tbody>
            {reading.keys.map((entry) => (
              <tr key={entry.key} className="border-t border-border/70 align-baseline">
                {/* A key keeps to one line; on a phone what it holds wraps, so the table keeps to its card. */}
                <th scope="row" className="whitespace-nowrap py-1 pr-3 text-left font-normal sm:w-0">
                  <code className={CODE}>{entry.key}</code>
                </th>
                <td className="py-1 pr-3 font-mono text-xs text-muted-foreground sm:w-0 sm:whitespace-nowrap">
                  {entry.holds}
                </td>
                <td className={cn("py-1 leading-snug", entry.became ? "text-foreground" : "text-muted-foreground")}>
                  {entry.became ?? COPY.notRead}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {listsOfLists.length > 0 ? (
        <p data-file-left-out="" className="text-caption leading-relaxed text-muted-foreground">
          {fillMessage(COPY.leftOut, { fields: listFormat.format(listsOfLists) })}
        </p>
      ) : null}
      {hidden.length > 0 ? (
        <p data-file-hidden="" className="text-caption leading-relaxed text-muted-foreground">
          {fillMessage(COPY.hidden, { fields: listFormat.format(hidden) })}
        </p>
      ) : null}
    </div>
  );
};

/**
 * The file written out again (#203 ruling 11): its first 64 KB with line numbers, the next 64 KB
 * on request, and a download of the whole file. A file under 64 KB shows whole. The shown text is
 * written only as far as it shows (`textChunks`); the whole file is written on a Worker, measured
 * for its size and lines (`writtenSize`) and written again for a download (`writtenFile`), so a
 * 9 MB file never holds the page up and its text is not kept for show.
 */
const FileViewer = ({ file, measure }: { file: SizedGraphFile; measure: Measure }) => {
  const written = measure.state === "measured" ? measure.size : null;
  const [count, setCount] = useState(() => chunkCounts.get(file) ?? 1);
  const chunks = useMemo(() => chunksOf(file, count), [file, count]);
  const text = useMemo(() => chunks.map((chunk) => chunk.text).join(""), [chunks]);
  const lines = linesIn(text);
  const numbers = useMemo(() => Array.from({ length: lines }, (_, line) => line + 1).join("\n"), [lines]);
  const whole = chunks.at(-1)?.last === true;
  const more = () => {
    chunkCounts.set(file, count + 1);
    setCount(count + 1);
  };
  const shown = formatFileSize(text.length) ?? "";
  const head = whole
    ? COPY.whole
    : written
      ? fillMessage(COPY.firstPart, { shown, size: formatFileSize(written.bytes) ?? "" })
      : fillMessage(COPY.firstPartUnmeasured, { shown });
  const linesShown = fillMessage(written ? COPY.linesShown : COPY.linesShownUnmeasured, {
    shown: lines.toLocaleString("en-US"),
    total: written?.lines.toLocaleString("en-US") ?? "",
  });

  return (
    <div
      data-file-viewer={file.name}
      className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-background/60"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-3 py-2">
        <p data-file-shown="" className="text-caption text-foreground">
          {head}
          <span className="text-muted-foreground"> · {linesShown}</span>
        </p>
        <span className="rounded-full border border-dashed border-input px-1.5 text-xs leading-4 text-muted-foreground">
          {COPY.writtenTag}
        </span>
      </div>
      <ScrollRegion
        aria-label={fillMessage(COPY.viewer, { name: file.name })}
        className="h-[22rem] overflow-auto overscroll-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <div className="flex min-w-max font-mono text-xs leading-[1.55]">
          <pre aria-hidden="true" className="sticky left-0 select-none border-r border-border bg-muted px-2.5 py-2 text-right text-muted-foreground">
            {numbers}
          </pre>
          <pre data-file-text="" className="px-3 py-2 text-foreground">
            {text}
          </pre>
        </div>
      </ScrollRegion>
      <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
        <Button
          size="sm"
          variant="outline"
          title={fillMessage(COPY.downloadTitle, { name: file.name })}
          onClick={() => void download(file)}
          data-file-download=""
          className="h-8 gap-1.5 max-sm:h-10"
        >
          <Download aria-hidden="true" /> {COPY.download}
          {written ? <span className="font-mono text-xs text-muted-foreground">{formatFileSize(written.bytes)}</span> : null}
        </Button>
        {whole ? null : (
          <Button size="sm" variant="ghost" onClick={more} data-file-next="" className="h-8 max-sm:h-10">
            {fillMessage(COPY.next, { size: CHUNK_WORDS })}
          </Button>
        )}
      </div>
    </div>
  );
};

/** One file: its facts beside its first chunk (#203: the layout both variants share). */
const FileCard = ({
  dataset,
  file,
  index,
  gave,
  bundled,
}: {
  dataset: ImportedDataset;
  file: SizedGraphFile;
  index: number;
  gave: string;
  bundled: boolean;
}) => {
  const measure = useWrittenSize(file);
  return (
    <Card data-file={file.name} className="grid grid-cols-1 gap-5 p-4 sm:p-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <FileFacts dataset={dataset} file={file} index={index} gave={gave} bundled={bundled} measure={measure} />
      <FileViewer file={file} measure={measure} />
    </Card>
  );
};

/**
 * An imported Dataset's Files (#205): the two honest notes, then each file with its size as
 * dropped and as written out again, what it gave, what each top-level key became and what was
 * left out, beside the file written out again. Read only: nothing here changes the Dataset.
 */
export const FilesPart = ({ dataset }: { dataset: DatasetCardModel }) => {
  const imported = useImportedDatasetStore((state) => state.datasets.get(dataset.sourceId));
  const gave = useMemo(() => (imported ? fileContributions(imported) : []), [imported]);
  return (
    <div data-files-part="" className="flex flex-col gap-4">
      <FilesNote bundled={dataset.bundledSample} />
      {imported && imported.files.length > 0 ? (
        imported.files.map((file, index) => (
          <FileCard
            // A file's place among its Dataset's files is its identity: one name can be read twice.
            key={index}
            dataset={imported}
            file={file}
            index={index}
            gave={gave[index]?.gave ?? ""}
            bundled={dataset.bundledSample}
          />
        ))
      ) : (
        <p className="text-sm text-muted-foreground">{COPY.noFiles}</p>
      )}
    </div>
  );
};
