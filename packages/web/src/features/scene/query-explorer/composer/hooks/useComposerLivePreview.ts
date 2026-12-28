import { generateUUID } from "@semantra/core";
import { useRef, useEffect } from "react";

import { upsertQueryAction, removeQueryAction } from "@/entities/query/command/actionBindingCommands";
import type { QueryCommand } from "@/entities/query/command/queryCommand";
import type { CommandCandidate } from "@/entities/query/command/text/queryTextTypes";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";

interface UseComposerLivePreviewOptions {
  livePreview: boolean;
  focused: boolean;
  value: string;
  best?: CommandCandidate;
}

export const useComposerLivePreview = ({
  livePreview,
  focused,
  value,
  best,
}: UseComposerLivePreviewOptions) => {
  const previewId = useRef(`preview:${generateUUID()}`).current;
  const previewLatest = useRef(best);
  previewLatest.current = best;

  useEffect(() => {
    const removePreview = () => {
      const namedStore = useNamedQueryStore.getState();
      const query = namedStore.queries.find((q) => q.id === previewId);
      if (query) {
        namedStore.removeByHandle(query.handle);
      }
      removeQueryAction(previewId);
    };

    if (!livePreview || !focused || value.trim() === "") {
      removePreview();
      return;
    }

    const handle = setTimeout(() => {
      const apply = previewLatest.current?.commands.find(
        (c): c is Extract<QueryCommand, { kind: "applyEffect" }> =>
          c.family === "traversal" && c.kind === "applyEffect"
      );
      if (!apply) {
        removePreview();
        return;
      }
      const handleStr = `autogen_${previewId.replace(/[^a-zA-Z0-9]/g, "")}`;
      useNamedQueryStore.getState().upsert({
        id: previewId,
        handle: handleStr,
        label: "Preview",
        producer: apply.producer ?? {
          kind: "pipeline",
          source: apply.source!,
          effectors: apply.effectors!,
        },
      });
      upsertQueryAction({
        queryId: previewId,
        action: apply.action,
        enabled: true,
        origin: "system",
        transient: true,
      });
    }, 160);

    return () => clearTimeout(handle);
  }, [livePreview, focused, value, previewId]);

  useEffect(
    () => () => {
      const namedStore = useNamedQueryStore.getState();
      const query = namedStore.queries.find((q) => q.id === previewId);
      if (query) {
        namedStore.removeByHandle(query.handle);
      }
      removeQueryAction(previewId);
    },
    [previewId]
  );

  return previewId;
};
