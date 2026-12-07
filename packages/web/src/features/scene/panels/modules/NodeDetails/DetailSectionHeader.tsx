import { type LucideIcon } from "lucide-react";
import { type ReactNode } from "react";

import { cn } from "@/shared/lib/utils";

/** Repeated section-header row: icon, title, hairline rule. `tone="violet"` recolors for the Wikidata-import section. */
export const DetailSectionHeader = ({
    icon: Icon,
    title,
    tone = "default",
}: {
    icon: LucideIcon;
    title: ReactNode;
    tone?: "default" | "violet";
}) => (
    <div className="flex items-center gap-2">
        <Icon
            size={14}
            className={tone === "violet" ? "text-primary" : "text-primary/70"}
        />
        <h3
            className={cn(
                "text-xs font-semibold",
                tone === "violet" ? "text-primary" : "text-muted-foreground"
            )}
        >
            {title}
        </h3>
        <div className={cn("h-px flex-1", tone === "violet" ? "bg-primary/30" : "bg-border/40")} />
    </div>
);
