import { Component, lazy, type ComponentType, type ErrorInfo, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { Workbench } from "@/features/shell/workbench/Workbench";
import { ROUTES } from "@/shared/config/routes";
import { PageError } from "@/shared/ui/PageError";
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
      <PageError
        layout="overlay"
        title="The scene controls stopped working."
        description="Try them again, or open your datasets."
        action={
          <Button type="button" onClick={this.retry}>
            Try again
          </Button>
        }
        back={
          <Button type="button" variant="outline" onClick={this.openDatasets}>
            Open datasets
          </Button>
        }
      />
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
        <PageError
          title="This page stopped working."
          description="The Scene is untouched. Try the page again, or go back to the Scene."
          action={
            <Button type="button" onClick={this.retry}>
              Retry
            </Button>
          }
          back={
            <Button asChild variant="outline">
              <Link to={ROUTES.scene}>Open the Scene</Link>
            </Button>
          }
        />
      </Workbench>
    );
  }
}
