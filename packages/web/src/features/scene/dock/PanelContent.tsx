import type { IDockviewPanelProps } from "dockview-react";
import { ArrowLeft } from "lucide-react";
import {
  Component,
  useMemo,
  useState,
  type ErrorInfo,
  type FunctionComponent,
  type ReactNode,
} from "react";

import { backToGraph } from "./panelCommands";
import { panelElementId } from "./panelIds";
import type { PanelDefinition } from "./panelRegistry";

import {
  PanelChromeContext,
  PanelFrameContext,
} from "@/features/scene/panels/shared/BasePanel";
import { getHost } from "@/shared/host/currentHost";
import { isEditableTarget } from "@/shared/lib/dom";
import { Button } from "@/shared/ui";

const EMBEDDED = { embedded: true } as const;

/** One Panel's crash leaves the Scene and the other Panels standing (spec §5). */
export class PanelErrorBoundary extends Component<
  { label: string; children: ReactNode },
  { error: Error | null; resetKey: number }
> {
  state = { error: null as Error | null, resetKey: 0 };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`The ${this.props.label} Panel crashed:`, error, info);
  }

  render() {
    if (!this.state.error)
      return (
        <div key={this.state.resetKey} className="contents">
          {this.props.children}
        </div>
      );
    return (
      <div
        role="alert"
        className="flex flex-col items-start gap-2 p-3 text-sm text-muted-foreground"
      >
        <p>The {this.props.label} Panel stopped working.</p>
        <details className="w-full">
          <summary className="cursor-pointer select-none">Details</summary>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words text-xs">
            {this.state.error.message}
          </pre>
        </details>
        <button
          type="button"
          className="rounded-md bg-muted px-2 py-1 text-foreground hover:bg-accent"
          onClick={() =>
            this.setState((previous) => ({
              error: null,
              resetKey: previous.resetKey + 1,
            }))
          }
        >
          Try again
        </button>
      </div>
    );
  }
}

/** The frame every Panel renders in, docked or in the phone sheet. */
export const PanelContent = ({ panel }: { panel: PanelDefinition }) => {
  const [bare, setBare] = useState(false);
  const frame = useMemo(() => ({ setBare }), []);
  const { Component: Body } = panel;
  return (
    <section
      id={panelElementId(panel.id)}
      data-semantra-panel={panel.id}
      aria-label={`${panel.label} Panel`}
      data-panel-frame={bare ? "bare" : "padded"}
      // The one scroll container, and the one inset (ticket 192); a bare Panel pads and scrolls itself.
      className={
        bare
          ? "flex h-full min-h-0 flex-col"
          : "h-full min-h-0 overflow-auto px-2.5 pb-2.5 pt-1"
      }
    >
      <PanelChromeContext.Provider value={EMBEDDED}>
        <PanelFrameContext.Provider value={frame}>
          <PanelErrorBoundary label={panel.label}>
            <Body panelId={panel.id} />
          </PanelErrorBoundary>
        </PanelFrameContext.Provider>
      </PanelChromeContext.Provider>
    </section>
  );
};

/**
 * A Panel in a host's side pane. Where the pane is too narrow for both, the Panel covers the graph
 * (plugin.css), and its header, shown only then, names it and leads back; so does Escape.
 */
const CoveringPanel = ({ panel }: { panel: PanelDefinition }) => (
  <div
    className="flex h-full min-h-0 flex-col"
    onKeyDown={(event) => {
      if (event.key !== "Escape" || event.defaultPrevented || isEditableTarget(event.target)) return;
      if (backToGraph()) event.stopPropagation();
    }}
  >
    <div data-panel-cover-header="" className="hidden shrink-0 items-center justify-between gap-2 border-b py-1 pl-2.5 pr-1">
      <span className="min-w-0 truncate text-sm font-semibold text-foreground">{panel.label}</span>
      <Button variant="ghost" size="sm" className="h-8 shrink-0 gap-1.5 px-2 text-xs" onClick={backToGraph}>
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        Back to graph
      </Button>
    </div>
    <div className="min-h-0 flex-1">
      <PanelContent panel={panel} />
    </div>
  </div>
);

/** dockview's component for one Panel. */
export const panelDockComponent = (
  panel: PanelDefinition,
): FunctionComponent<IDockviewPanelProps> => {
  const DockPanel = () => (getHost().preferredLayout === "thin" ? <CoveringPanel panel={panel} /> : <PanelContent panel={panel} />);
  DockPanel.displayName = `Panel(${panel.id})`;
  return DockPanel;
};
