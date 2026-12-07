import type { IDockviewPanelProps } from "dockview-react";
import {
  Component,
  useMemo,
  useState,
  type ErrorInfo,
  type FunctionComponent,
  type ReactNode,
} from "react";

import { panelElementId } from "./panelIds";
import type { PanelDefinition } from "./panelRegistry";

import {
  PanelChromeContext,
  PanelFrameContext,
} from "@/features/scene/panels/shared/BasePanel";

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

/** dockview's component for one Panel. */
export const panelDockComponent = (
  panel: PanelDefinition,
): FunctionComponent<IDockviewPanelProps> => {
  const DockPanel = () => <PanelContent panel={panel} />;
  DockPanel.displayName = `Panel(${panel.id})`;
  return DockPanel;
};
