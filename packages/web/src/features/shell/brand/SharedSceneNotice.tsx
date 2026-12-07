import { Share2, X } from "lucide-react";
import { useState } from "react";

import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { IconButton } from "@/shared/ui";

/** Under the brand card on a scene opened from a share link. Dismissible for this view. */
export const SharedSceneNotice = () => {
  const originSlug = useSceneSessionStore((s) => s.originSlug);
  const [dismissed, setDismissed] = useState(false);
  if (!originSlug || dismissed) return null;

  return (
    <div
      role="status"
      className="pointer-events-auto flex w-[19rem] max-w-full items-start gap-2 rounded-xl border border-violet-500/30 bg-slate-900/90 px-3 py-2 text-xs text-violet-100 shadow-lg backdrop-blur-sm"
    >
      <Share2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        Viewing a shared scene. Your edits are local. Share to save your own copy.
      </span>
      <IconButton
        icon={X}
        label="Dismiss shared-scene notice"
        title=""
        size="xs"
        tone="violet"
        onClick={() => setDismissed(true)}
        className="shrink-0 rounded hover:bg-transparent"
      />
    </div>
  );
};
