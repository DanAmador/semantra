import { Component, Fragment, type ErrorInfo, type ReactNode } from "react";

import { useDevModeStore } from "@/shared/config/devMode";
import { isEmbedded } from "@/shared/host/currentHost";
import { isStaleBuildError, recoverFromStaleBuild } from "@/shared/lib/staleBuild";
import { PageError } from "@/shared/ui/PageError";
import { Button } from "@/shared/ui/primitives/button";

type ErrorBoundaryVariant = "app" | "scene";

interface AppErrorBoundaryProps {
  variant: ErrorBoundaryVariant;
  children: ReactNode;
  /** Called once the boundary mounts without its children crashing; the static demo uses this to clear its boot sentinel. */
  onHealthy?: () => void;
  /** When provided, the fallback shows a "Start fresh" escape hatch to quarantine a poisoned saved workspace and reload clean. */
  onReset?: () => void;
}

interface AppErrorBoundaryState {
  error: Error | null;
  resetKey: number;
}

const ErrorDetail = ({ error }: { error: Error }) => {
  const devMode = useDevModeStore((s) => s.devMode);

  if (!devMode) return null;

  return (
    <pre className="mt-4 max-h-64 overflow-auto rounded-lg border border-border bg-muted p-3 text-left text-xs text-destructive">
      {error.message}
      {error.stack ? `\n${error.stack}` : ""}
    </pre>
  );
};

/**
 * The page was loaded from an older build and one of its lazy chunks is gone. This is
 * not a crash: `recoverFromStaleBuild` reloads onto the new build, and this says why.
 * There is no "Reload scene" (a remount cannot refetch a failed `React.lazy` import)
 * and no "Start fresh" (the saved scene is not the problem).
 */
const StaleBuildFallback = ({ variant, error }: { variant: ErrorBoundaryVariant; error: Error }) => (
  <PageError
    layout={variant === "scene" ? "fill" : "screen"}
    role="status"
    title="Semantra was updated."
    description="Reloading gets the new version. Files you imported this session will need importing again."
    action={
      <Button type="button" onClick={() => window.location.reload()}>
        Reload
      </Button>
    }
    /* `recoverFromStaleBuild` is already running (started from `componentDidCatch`)
       and will reload on its own; this just says so, so the button isn't the only
       sign anything is happening. */
    note="Reloading in a moment."
    detail={<ErrorDetail error={error} />}
  />
);

/**
 * Class error boundary with two fallback presentations: "app" (full-page, hard reload) and
 * "scene" (panel-sized, remounts just its subtree via a `resetKey`-bumped React `key`). Embedded in
 * another app, "app" is pane-sized and its Reload remounts too: the window belongs to the host.
 */
export class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { error: null, resetKey: 0 };

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return { error };
  }

  componentDidMount() {
    // Skipped on a first-render crash since getDerivedStateFromError already set `error`.
    if (!this.state.error) this.props.onHealthy?.();
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("AppErrorBoundary caught an error:", error, errorInfo);
    // A lazy chunk from an older build is gone (a deploy or a watcher rebuild).
    // Only a full reload onto the new build fixes it; start it now. Never inside another app: the
    // window is the host's (Obsidian), and the plugin build has no lazy chunks (F2).
    if (isStaleBuildError(error) && !isEmbedded()) void recoverFromStaleBuild();
  }

  handleReloadScene = () => {
    this.setState((prev) => ({ error: null, resetKey: prev.resetKey + 1 }));
  };

  render() {
    const { error, resetKey } = this.state;
    const { variant, children, onReset } = this.props;

    if (error) {
      // Inside another app a reload would restart the host's window: Reload remounts instead (F2).
      const embedded = isEmbedded();
      if (isStaleBuildError(error) && !embedded) {
        return <StaleBuildFallback variant={variant} error={error} />;
      }

      if (variant === "scene") {
        return (
          <PageError
            layout="fill"
            title="The 3D scene crashed."
            description="You can try reloading just the scene without leaving the page."
            action={
              <Button type="button" onClick={this.handleReloadScene}>
                Reload scene
              </Button>
            }
            back={
              onReset ? (
                <Button type="button" variant="outline" onClick={onReset}>
                  Start fresh
                </Button>
              ) : undefined
            }
            detail={<ErrorDetail error={error} />}
          />
        );
      }

      return (
        <PageError
          layout={embedded ? "fill" : "screen"}
          title="Something broke."
          description="An unexpected error stopped the app from rendering. Reloading usually fixes it."
          action={
            <Button
              type="button"
              onClick={embedded ? this.handleReloadScene : () => window.location.reload()}
            >
              Reload
            </Button>
          }
          back={
            onReset ? (
              <Button type="button" variant="outline" onClick={onReset}>
                Start fresh
              </Button>
            ) : undefined
          }
          detail={<ErrorDetail error={error} />}
        />
      );
    }

    // A keyed Fragment, not a wrapper element: a reset still remounts the children, and no
    // box sits between them and the layout above (a bare div collapsed `h-full` to 0 in a host pane).
    return <Fragment key={resetKey}>{children}</Fragment>;
  }
}
