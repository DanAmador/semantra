import { GitCommitVertical } from "lucide-react";
import { toast } from "sonner";

import { DetailSectionHeader } from "./DetailSectionHeader";

import { Button } from "@/shared/ui";

export const WikidataProvenanceSection = ({
    properties,
    onRevert,
}: {
    properties: Record<string, unknown>;
    onRevert: (runId: string) => void;
}) => {
    const runIds = Array.isArray(properties.provenanceRunIds)
        ? properties.provenanceRunIds.map(String)
        : [];

    if (runIds.length === 0) {
        return (
            <div className="rounded-lg border border-dashed bg-muted/10 p-3 text-sm text-muted-foreground">
                No Wikidata import run is recorded for this node.
            </div>
        );
    }

    return (
        <section className="space-y-3 rounded-xl border border-primary/40 bg-primary/10 p-4">
            <DetailSectionHeader icon={GitCommitVertical} title="Wikidata import runs" tone="violet" />
            <div className="flex flex-wrap gap-2">
                {runIds.map((runId) => (
                    <div key={runId} className="flex items-center gap-2 rounded-md border border-primary/50 bg-background/70 px-2 py-1">
                        <span className="font-mono text-2xs text-primary">{runId.slice(0, 28)}</span>
                        <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-2xs text-primary hover:bg-primary/10"
                            onClick={() => {
                                onRevert(runId);
                                toast.success("Wikidata expansion reverted");
                            }}
                        >
                            Undo Expand
                        </Button>
                    </div>
                ))}
            </div>
        </section>
    );
};
