import { Component, lazy, type ComponentType, type ErrorInfo, type ReactNode } from "react";

import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { Workbench } from "@/features/shell/workbench/Workbench";
import { Button } from "@/shared/ui/primitives/button";

interface ShellErrorBoundaryState {
  error: Error | null;
  resetKey: number;
}

/**
 * Catches a crash in the scene's chrome (the zones: toolbar, strip, Filters)
 * and the tour runner, which mounts inside it.
 * There is no app sidebar and no datasets page (#177), so besides a retry the
 * fallback offers the Datasets drawer, which lives in this chrome: it retries
 * with the drawer open, where a Dataset can be switched off. A crash in the 3D
 * canvas has its own boundary and leaves this chrome, and its Datasets button,
 * standing.
 */
export class ShellErrorBoundary extends Component<{ children: ReactNode }, ShellErrorBoundaryState> {
  state: ShellErrorBoundaryState = { error: null, resetKey: 0 };

  static getDerivedStateFromError(error: Error): Partial<ShellErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("ShellErrorBoundary caught an error:", error, errorInfo);
  }

  retry = () => {
    this.setState((prev) => ({ error: null, resetKey: prev.resetKey + 1 }));
  };

  openDatasets = () => {
    useDatasetsDrawerStore.getState().setOpen(true);
    this.retry();
  };

  render() {
    const { error, resetKey } = this.state;
    if (!error) return <div key={resetKey} className="contents">{this.props.children}</div>;

    return (
      <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center px-6">
        <div
          role="alert"
          className="pointer-events-auto w-full max-w-md rounded-2xl border border-red-500/30 bg-slate-950/95 px-6 py-5 text-center text-sm text-red-100 shadow-2xl"
        >
          <p className="text-base font-semibold text-slate-50">The scene controls stopped working.</p>
          <p className="mt-1 text-slate-300">Try them again, or open your datasets.</p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={this.retry}
              className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-violet-500"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={this.openDatasets}
              className="rounded-lg border border-slate-500/40 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:bg-slate-500/10"
            >
              Open datasets
            </button>
          </div>
        </div>
      </div>
    );
  }
}

/**
 * A page that loads its body lazily, where a failed download can be asked for again. React.lazy
 * keeps a rejected import for good, so on failure the inner component is swapped for a fresh one
 * and the next mount (the boundary's Retry) downloads again.
 */
export const lazyWithRetry = (load: () => Promise<{ default: ComponentType }>) => {
  let Inner: ComponentType = lazy(retrying);
  function retrying() {
    return load().catch((error: unknown) => {
      Inner = lazy(retrying);
      throw error;
    });
  }
  const Loadable = () => <Inner />;
  return Loadable;
};

/**
 * Catches a crash, or a failed download, in a page body (the Workspace overview, a Dataset's page).
 * Only the page shows the error, with Retry and the way back to the Scene: the Scene itself is
 * mounted by the app shell outside the page's outlet, so it stays alive behind the page instead of
 * going with the app-wide error screen.
 */
export class PageErrorBoundary extends Component<{ title: string; children: ReactNode }, ShellErrorBoundaryState> {
  state: ShellErrorBoundaryState = { error: null, resetKey: 0 };

  static getDerivedStateFromError(error: Error): Partial<ShellErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("PageErrorBoundary caught an error:", error, errorInfo);
  }

  retry = () => {
    this.setState((prev) => ({ error: null, resetKey: prev.resetKey + 1 }));
  };

  render() {
    const { error, resetKey } = this.state;
    if (!error) return <div key={resetKey} className="contents">{this.props.children}</div>;
    return (
      <Workbench title={this.props.title} width="wide" workspaceLinks>
        <div role="alert" className="rounded-xl border p-6 text-sm">
          <h2 className="font-semibold leading-none tracking-tight">This page stopped working.</h2>
          <p className="mb-4 mt-1.5 max-w-xl text-muted-foreground">
            The Scene is untouched. Try the page again, or go back to the Scene.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" onClick={this.retry}>
              Retry
            </Button>
          </div>
        </div>
      </Workbench>
    );
  }
}
