import { Camera, Database, ExternalLink, Network } from "lucide-react";

import {
  communityLabel,
  nodeProvenance,
  outlineGroupLabel,
  provenanceSentence,
} from "./inspectorModel";
import type { DetailNode } from "./useInspectedNodeDetails";

import { useGraphStore } from "@/entities/brain/store";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { expandHub } from "@/features/interaction/lib/groupFold";
import { useNodeActions, type NodeAction } from "@/features/interaction/ui/CanvasContextMenu/useNodeActions";
import { foldHubOf, foldNodeCount } from "@/features/scene/derivation/fold/foldHubLabel";
import { useActiveGroupings } from "@/features/scene/derivation/groupings/useActiveGroupings";
import { useGroupingAlgorithmRevision } from "@/features/scene/derivation/groupings/useGroupingAlgorithmRevision";
import { getSceneGroups } from "@/features/scene/graph/view/Graph/Territories/sceneGroups";
import { captureSceneBlock, useCaptureState } from "@/features/scene/sequence/captureSceneBlock";
import { getHost } from "@/shared/host/currentHost";
import { isHttpsAddress } from "@/shared/host/hostPort";

/**
 * Above a folded Group's hub (scene-ux 089): the hub is its best-linked member, so the details
 * below are that member's own, and this says the node stands for a Group, with the Group's name and
 * an Open button. Nothing for any other node.
 */
export const InspectorGroupHub = ({ node }: { node: DetailNode }) => {
  const brain = useGraphStore((state) => state.brain);
  const hub = foldHubOf(brain, node.id);
  if (!hub) return null;
  return (
    <div
      data-testid="inspector-group-hub"
      className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-primary/30 bg-primary/10 px-2.5 py-1.5"
    >
      <div className="min-w-0 text-caption leading-snug">
        <p className="font-medium text-foreground">{`Group hub, ${foldNodeCount(hub.count)}`}</p>
        {hub.name ? <p className="truncate text-muted-foreground" title={hub.name}>{hub.name}</p> : null}
      </div>
      <button
        type="button"
        className="shrink-0 rounded-md border border-foreground/15 px-2 py-1 text-caption text-foreground hover:bg-foreground/10"
        onClick={() => expandHub(brain, node.id)}
      >
        Open
      </button>
    </div>
  );
};

/**
 * The inspector's Source (#86): where the node lives (its dataset; the id copies from the title's
 * menu), and which of the viewer's queries brought it in.
 */
export const InspectorOrigin = ({
  node,
  sourceName,
}: {
  node: DetailNode;
  sourceName: string | undefined;
}) => {
  const queries = useNamedQueryStore((state) => state.queries);
  const status = useNamedQueryStore((state) => state.status);
  const provenance = provenanceSentence(nodeProvenance(node.id, queries, status));

  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-caption">
      {sourceName ? (
        <p className="flex min-w-0 items-center gap-1.5 text-muted-foreground" title={node.id}>
          <Database className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{sourceName}</span>
        </p>
      ) : null}
      {provenance ? <p className="text-muted-foreground">{provenance}</p> : null}
    </div>
  );
};

const noop = () => {};

const iconButtonClass =
  "inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

/** The words a tooltip gives an icon: its label, its key or gesture, and any hover text of its own. */
const tooltipOf = (action: NodeAction): string => {
  const key = action.shortcut ?? action.hint;
  return [key ? `${action.label} (${key})` : action.label, action.title].filter(Boolean).join(". ");
};

/**
 * A node's page as a real link, in a new tab, like the buttons beside it. A host that opens
 * addresses outside the app (`openExternal`) opens an https one; without one, or for an http one
 * (which a host refuses), the browser follows the link. Never `preventDefault` before the host is sure to open it.
 */
const ActionLink = ({ href, label, title }: { href: string; label: string; title: string }) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    title={`${title}. ${href}`}
    aria-label={`${label} (new tab)`}
    data-inspector-open=""
    className={iconButtonClass}
    onClick={(event) => {
      const { openExternal } = getHost();
      if (!openExternal || !isHttpsAddress(href)) return;
      event.preventDefault();
      openExternal.call(getHost(), href);
    }}
  >
    <ExternalLink className="h-4 w-4" aria-hidden="true" />
  </a>
);

/**
 * The inspector header's actions, as icon buttons with their keys in the tooltip: the right-click
 * menu's own list in its own order (`useNodeActions`, quiet-scene 134), without Explore, since
 * this is Explore, and without the connector's tools, which stay the Explore menu's. Actions that cannot run on the node are not in the list.
 */
export const InspectorActions = ({ node }: { node: DetailNode }) => {
  const actions = useNodeActions(node.id, noop).filter((action) => action.id !== "explore" && !action.tool);
  return (
    <div role="group" aria-label="Node actions" className="flex flex-wrap items-center gap-0.5">
      {actions.map((action) => {
        if (action.href) return <ActionLink key={action.id} href={action.href} label={action.label} title={tooltipOf(action)} />;
        const Icon = action.icon;
        return (
          <button
            key={action.id}
            type="button"
            title={tooltipOf(action)}
            aria-label={action.label}
            aria-keyshortcuts={action.shortcut}
            className={iconButtonClass}
            onClick={action.run}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
};

/**
 * Capture block, beside the node's actions but not one of them: it acts on the whole Scene, not this
 * node (quiet-scene/164). Disabled, with its title saying why, when there is nothing to capture.
 */
export const InspectorCapture = () => {
  const capture = useCaptureState();
  return (
    <button
      type="button"
      title={capture.title}
      aria-label={capture.label}
      disabled={capture.disabled}
      className={iconButtonClass}
      onClick={captureSceneBlock}
    >
      <Camera className="h-4 w-4" aria-hidden="true" />
    </button>
  );
};

/** The Group stat while Louvain's numbering is still on its way from the grouping Worker. */
const FINDING_GROUP = "Finding…";

/**
 * The node's Group, one key and value row of its properties: the Group territories draw (#124), the
 * node's innermost Group of the Outline Grouping, else its community. Nothing when it has none.
 */
export const InspectorGroup = ({ node }: { node: DetailNode }) => {
  const brain = useGraphStore((state) => state.brain);
  const { outline } = useActiveGroupings();
  // Re-reads the numbering below when a Louvain result lands from the grouping Worker (#185).
  useGroupingAlgorithmRevision();
  const community = ((): { label: string; path: string } | null => {
    if (outline) return outlineGroupLabel(outline, node.id);
    // Nothing outlined: the scene's community numbering, memoised on topology. Where the data
    // has no community it is Louvain's, from the grouping Worker, which may still be on its way.
    const groups = getSceneGroups(brain);
    const groupIndex = groups.groupIndexByNode.get(node.id);
    const label = communityLabel(
      groupIndex === undefined ? undefined : groups.groups[groupIndex],
      groups.numberedCount,
    );
    if (label === null && groups.pending) return { label: FINDING_GROUP, path: "Finding the node's Group" };
    return label === null ? null : { label, path: label };
  })();
  if (!community) return null;
  return (
    <dl className="flex items-baseline justify-between gap-3 text-caption">
      <dt className="flex items-center gap-1 text-muted-foreground">
        <Network className="h-3 w-3" aria-hidden="true" />
        Group
      </dt>
      <dd className="min-w-0 truncate text-foreground" title={community.path}>{community.label}</dd>
    </dl>
  );
};
