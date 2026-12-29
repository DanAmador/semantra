import { AlertCircle, RefreshCw } from "lucide-react";

import { VECTOR_HOST } from "@/entities/query/lib/wikidataVectorClient";
import { type SinkErrorPresentation } from "@/features/scene/ui/semanticSinkErrorState";
import { useBackoffCountdown } from "@/features/scene/ui/useBackoffCountdown";
import { queryClient } from "@/shared/api/queryClient";
import { sinkEmbeddingsRootKey } from "@/shared/api/queryKeys";
import { similarSettingsAction } from "@/shared/host/similarAccess";
import { Button } from "@/shared/ui";

/**
 * Re-runs every active sink's semantic query by invalidating its TanStack query key,
 * the same path a user already triggers (single-lever invariant). The shared backoff
 * gate still guards the actual request, so an early Retry just parks.
 */
const retrySinkSemanticRuns = (): void => {
  void queryClient.invalidateQueries({ queryKey: sinkEmbeddingsRootKey });
};

/**
 * Sink error block: self-recovering states for rate-limit (countdown + Retry at 0)
 * or outage (immediate Retry); unknown errors keep their raw text. Never surfaces a bare `"failed (429)"`.
 */
export const SinkErrorNotice = ({
  error,
}: {
  error: SinkErrorPresentation | null;
}) => {
  const secondsRemaining = useBackoffCountdown(VECTOR_HOST);

  if (!error) return null;

  const settings = error.kind === "off" ? similarSettingsAction() : undefined;
  if (error.kind === "other" || error.kind === "off") {
    return (
      <div className="flex items-center gap-1 text-[10px] text-red-400">
        <AlertCircle className="h-3 w-3 shrink-0" />
        <span>{error.message}</span>
        {settings ? (
          <Button size="sm" variant="ghost" className="h-6 shrink-0 px-2 text-[10px] text-muted-foreground hover:text-foreground" onClick={settings.onClick}>
            {settings.label}
          </Button>
        ) : null}
      </div>
    );
  }

  const isThrottled = error.kind === "throttled";
  const countingDown = isThrottled && secondsRemaining > 0;
  const retryDisabled = countingDown;

  return (
    <div className="flex items-center justify-between gap-2 text-[10px] text-red-400">
      <div className="flex min-w-0 items-center gap-1">
        <AlertCircle className="h-3 w-3 shrink-0" />
        <span className="truncate">
          {error.message}
          {countingDown ? ` Retry in ${secondsRemaining}s.` : ""}
        </span>
      </div>
      <Button
        size="sm"
        variant="ghost"
        className="h-6 shrink-0 gap-1 px-2 text-[10px] text-muted-foreground hover:text-foreground disabled:opacity-40"
        disabled={retryDisabled}
        onClick={retrySinkSemanticRuns}
      >
        <RefreshCw className="h-3 w-3" />
        Retry
      </Button>
    </div>
  );
};
