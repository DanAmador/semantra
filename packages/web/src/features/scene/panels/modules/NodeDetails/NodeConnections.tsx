import { ArrowDownLeft, ArrowUpRight, Eye, EyeOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useHoverStore } from "@/entities/brain/store";
import { humanizePredicate } from "@/entities/query/lib/tripleView";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { vaultNotePath } from "@/features/host-vault/vaultNodeAction";
import { isEdgeHidden, toggleEdgeHidden } from "@/features/interaction/lib/hideEdge";
import {
  selectEdge,
  selectNode,
} from "@/features/interaction/state/selectionActions";
import { getHost } from "@/shared/host/currentHost";
import type { HostLinkPassage } from "@/shared/host/hostPort";
import { cn } from "@/shared/lib/utils";
import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from "@/shared/ui";

interface NodeConnectionsProps {
    /** The inspected node: with it, a link between two vault notes shows where it is written (ticket 148). */
    nodeId?: string;
    edges: Array<{
        key: string;
        attributes: Record<string, unknown>;
        otherNodeId: string;
        otherNodeLabel: string;
        direction: "outgoing" | "incoming";
    }>;
}

// Direction is intentionally carried by icon shape (ArrowDownLeft vs ArrowUpRight) as well
// as color, so it never reads as color-only. Both tokens below come from the warm-charcoal /
// ember family (slate + violet are the two Tailwind scales remapped in tailwind.config.cjs):
// outgoing gets the ember accent (violet-400, this node's own assertion), incoming stays a
// quieter warm neutral (slate-400, something pointing in). The previous emerald/violet pair
// read as one cold + one warm; this keeps both warm while preserving the shape distinction.
const DIRECTION_TONE: Record<"incoming" | "outgoing", { active: string; inactive: string }> = {
    incoming: { active: "text-muted-foreground", inactive: "text-muted-foreground/30" },
    outgoing: { active: "text-primary", inactive: "text-primary/30" },
};

const relationOf = (edge: NodeConnectionsProps["edges"][0]) =>
    humanizePredicate(String(edge.attributes.label ?? edge.attributes.type ?? "Connected"));

/** Passages read while the Inspector is open, by `source\0target`. */
type PassageCache = Map<string, Promise<HostLinkPassage | null>>;

/** Links written in a property: they show the property's name, not a passage of the body. */
const PROPERTY_RELATIONS = new Set(["up", "related", "property", "blocked_by"]);

/**
 * Where `source` links to `target`, read from the host once the row is on screen, once per pair while
 * the Inspector is open. Nothing in a browser, or for a link that is not between two vault notes.
 */
const useLinkPassage = (source: string | null, target: string | null, cache: PassageCache) => {
    const ref = useRef<HTMLDivElement>(null);
    const [passage, setPassage] = useState<HostLinkPassage | null>(null);
    useEffect(() => {
        const host = getHost();
        const read = host.linkPassage;
        const element = ref.current;
        if (!source || !target || !read || !element) return;
        let live = true;
        const load = () => {
            const key = `${source}\0${target}`;
            let pending = cache.get(key);
            if (!pending) {
                pending = read.call(host, source, target).catch(() => null);
                cache.set(key, pending);
            }
            void pending.then((found) => {
                if (live) setPassage(found);
            });
        };
        // ponytail: without IntersectionObserver (jsdom) every row reads at once.
        if (typeof IntersectionObserver === "undefined") {
            load();
            return () => {
                live = false;
            };
        }
        const observer = new IntersectionObserver((entries) => {
            if (!entries.some((entry) => entry.isIntersecting)) return;
            observer.disconnect();
            load();
        });
        observer.observe(element);
        return () => {
            live = false;
            observer.disconnect();
        };
    }, [source, target, cache]);
    return { ref, passage };
};

/** The passage as plain text (never rendered Markdown), the link marked; or the property's name. */
const LinkPassage = ({ passage, inProperty }: { passage: HostLinkPassage; inProperty: boolean }) => {
    const { body, property } = passage;
    if (property !== undefined && (inProperty || !body)) {
        return <p className="ml-7 truncate text-xs text-muted-foreground">Property · {property}</p>;
    }
    if (!body) return null;
    const { line, start, end } = body.highlight;
    return (
        <p
            data-testid="link-passage"
            className="ml-7 whitespace-pre-wrap break-words border-l border-border/60 pl-2 text-xs text-muted-foreground"
        >
            {body.lines.map((text, i) => (
                <span key={i}>
                    {i > 0 && "\n"}
                    {i === line ? (
                        <>
                            {text.slice(0, start)}
                            <mark className="rounded-sm bg-primary/20 text-foreground">{text.slice(start, end)}</mark>
                            {text.slice(end)}
                        </>
                    ) : (
                        text
                    )}
                </span>
            ))}
        </p>
    );
};

const EdgeRow = ({ edge, nodeId, cache }: { edge: NodeConnectionsProps["edges"][0]; nodeId?: string; cache: PassageCache }) => {
    const isIncoming = edge.direction === "incoming";
    // Route through the same `humanizePredicate` as the Properties tab (`tripleView.ts`)
    // so a raw edge type (e.g. "instance of") never renders in a different casing than
    // the identical predicate shown one tab over — the two-casing defect this guards.
    const label = relationOf(edge);
    const self = nodeId === undefined ? null : vaultNotePath(nodeId);
    const other = vaultNotePath(edge.otherNodeId);
    const { ref, passage } = useLinkPassage(isIncoming ? other : self, isIncoming ? self : other, cache);

    const setHoveredEdge = useHoverStore((state) => state.setHoveredEdge);
    const setHoveredNode = useHoverStore((state) => state.setHoveredNode);
    const clearHovered = useHoverStore((state) => state.clearHovered);
    // The eye hides this connection through its own hide Query (`hideEdge.ts`); a connection
    // another Query hides is shown dimmed, with the eye saying so rather than offering a no-op.
    const hidden = useNamedQueryStore((state) => isEdgeHidden(state.queries, edge.key));
    const isActive = !hidden && ((edge.attributes.active as boolean | undefined) ?? true);
    const hiddenElsewhere = !hidden && !isActive;
    const eyeLabel = hidden ? "Show connection" : hiddenElsewhere ? "Hidden by a query" : "Hide connection";

    const properties = Object.entries(edge.attributes).filter(
        ([k]) => !["label", "type", "id", "source", "target", "active", "isHighlighted", "isActive", "isHovered", "isDimmed"].includes(k)
    );

    const handlePointerEnter = () => {
        setHoveredEdge(edge.key);
        setHoveredNode(edge.otherNodeId);
    };

    const handlePointerLeave = () => {
        clearHovered();
    };

    const handleSelect = (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        
        const mode = e.shiftKey || e.metaKey || e.ctrlKey ? "add" : "replace";
        
        selectEdge(edge.key, mode);
        selectNode(edge.otherNodeId, mode);
    };

    const handleToggleActive = (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        toggleEdgeHidden(edge.key, `${label} ${edge.otherNodeLabel}`);
    };

    const DirectionIcon = isIncoming ? ArrowDownLeft : ArrowUpRight;
    const directionTone = DIRECTION_TONE[edge.direction];

    return (
        <div ref={ref} className="space-y-1">
            <TooltipProvider>
                <Tooltip>
                    <TooltipTrigger asChild>
                        {/* Row container, not a real <button>: the visibility toggle below is a genuine
                            <button>, and a <button> may not nest inside another <button> (invalid HTML).
                            Keeping the row a plain interactive <div> (same technique the previous Badge
                            div used) lets the nested control stay a real, keyboard-and-AT-reachable
                            button while the row itself keeps its click-to-select behavior. */}
                        <div
                            onPointerEnter={handlePointerEnter}
                            onPointerLeave={handlePointerLeave}
                            onClick={handleSelect}
                            data-testid="edge-row"
                            className={cn(
                                "flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm transition-all cursor-pointer select-none shadow-sm",
                                isActive
                                    ? "border-border/40 bg-muted/40 hover:bg-muted/60 text-foreground"
                                    : "border-border/40 border-dashed bg-muted/10 text-muted-foreground/40 opacity-60"
                            )}
                        >
                            <button
                                type="button"
                                onClick={handleToggleActive}
                                disabled={hiddenElsewhere}
                                className="flex shrink-0 items-center justify-center rounded p-1 hover:bg-foreground/10 transition-colors disabled:pointer-events-none"
                                title={eyeLabel}
                                aria-label={eyeLabel}
                                aria-pressed={!hidden}
                            >
                                {isActive ? (
                                    <Eye size={12} className="text-primary/70" />
                                ) : (
                                    <EyeOff size={12} className="text-muted-foreground/50" />
                                )}
                            </button>

                            <DirectionIcon
                                size={12}
                                className={cn("shrink-0", isActive ? directionTone.active : directionTone.inactive)}
                            />

                            <span className="min-w-0 flex-1 truncate text-sm font-medium">
                                {edge.otherNodeLabel}
                            </span>
                        </div>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="p-2 text-xs max-w-xs">
                        <div className="space-y-1.5">
                            <div className="flex items-center gap-2 border-b border-border/50 pb-1 mb-1">
                                <span className="font-semibold text-primary">
                                    {isIncoming ? "Incoming" : "Outgoing"} Connection
                                </span>
                            </div>
                            <div className="flex flex-col gap-0.5">
                                <span className="text-muted-foreground">Target: {edge.otherNodeLabel}</span>
                                <span className="font-mono text-xs text-muted-foreground/80">{edge.otherNodeId}</span>
                            </div>
                            {properties.length > 0 && (
                                <div className="pt-1 mt-1 border-t border-border/50">
                                    {properties.map(([k, v]) => (
                                        <div key={k} className="flex gap-2">
                                            <span className="font-semibold opacity-80 capitalize">{k}:</span>
                                            <span className="truncate">{String(v)}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </TooltipContent>
                </Tooltip>
            </TooltipProvider>
            {passage && <LinkPassage passage={passage} inProperty={PROPERTY_RELATIONS.has(String(edge.attributes.type ?? ""))} />}
        </div>
    );
};

/** A node's links grouped by relation, the biggest group first (quiet-scene 134). */
export const NodeConnections = ({ edges, nodeId }: NodeConnectionsProps) => {
    const [cache] = useState<PassageCache>(() => new Map());
    if (edges.length === 0) return null;

    const groups = new Map<string, NodeConnectionsProps["edges"]>();
    for (const edge of edges) {
        const relation = relationOf(edge);
        groups.set(relation, [...(groups.get(relation) ?? []), edge]);
    }
    const sorted = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));

    return (
        <div className="space-y-4">
            {sorted.map(([relation, group]) => (
                <section key={relation} aria-label={relation} className="space-y-2">
                    <h4 className="flex items-baseline justify-between gap-2 px-1 text-xs font-semibold text-muted-foreground">
                        <span className="truncate">{relation}</span>
                        <span className="shrink-0 font-mono text-xs">{group.length}</span>
                    </h4>
                    <div className="flex flex-col gap-1.5">
                        {group.map((edge) => (
                            <EdgeRow key={edge.key} edge={edge} nodeId={nodeId} cache={cache} />
                        ))}
                    </div>
                </section>
            ))}
        </div>
    );
};
