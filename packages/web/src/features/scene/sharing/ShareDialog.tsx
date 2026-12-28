import { Check, Copy, Loader2, Share2, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";

import { MAX_SHARED_NAME_LENGTH, shareErrorMessage, shareWorkspace } from "./sharedWorkspaceStore";

import { sampleGraphForSourceName } from "@/features/datasets/model/sampleGraphs";
import { hasVaultDataset } from "@/features/obsidian-connector/obsidianDataset";
import { SHARED_FILES_BUCKET } from "@/features/saved-workspaces/datasetFileStorage";
import { accountClient, savedWorkspaceErrorMessage } from "@/features/saved-workspaces/savedWorkspaceApi";
import { importedDatasetsInScene, storeDatasetCopies } from "@/features/scene/saved/datasetCopies";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { isSupabaseConfigured } from "@/shared/api/supabaseClient";
import { useAuth } from "@/shared/auth/AuthProvider";
import { linkOutOfApp, sharedScenePath } from "@/shared/config/routes";
import { useCopiedFlag } from "@/shared/hooks/useCopiedFlag";
import {
  Alert,
  AlertDescription,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from "@/shared/ui";

/** A file the person imported, as opposed to a bundled sample, which a visitor's browser downloads itself. */
const isOwnImport = (dataset: { name: string }): boolean => !sampleGraphForSourceName(dataset.name);

interface ShareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The share this scene was opened from (fork lineage), if any. */
  forkedFrom?: string;
}

type Phase =
  | { status: "confirm" }
  | { status: "pending" }
  | { status: "success"; url: string; isFork: boolean; filesLeftOut: boolean }
  | { status: "error"; message: string };

/** The hosted site's address: inside Obsidian the page's own origin is `app://obsidian.md`. */
const buildLink = (slug: string): string => linkOutOfApp(sharedScenePath(slug));

/** Plugin spec §13: a vault is shared only after the person says they know it will be public. */
export const PUBLIC_VAULT_CONFIRMATION =
  "This will be public. Anyone with the link can open it. Note vectors are left out of the shared copy.";

/**
 * Publishing an immutable copy is outward-facing, so it never fires on the bare
 * top-bar click, only from this confirm dialog; serialization + the Supabase POST run
 * behind the pending spinner ({@link runShare}), and failure never closes silently.
 */
export const ShareDialog = ({
  open,
  onOpenChange,
  forkedFrom,
}: ShareDialogProps) => {
  const [phase, setPhase] = useState<Phase>({ status: "confirm" });
  const { copied, copy, reset: resetCopied } = useCopiedFlag();
  const { session } = useAuth();
  // Imported files go in the link only from an Account: the public bucket takes no anonymous uploads.
  const withAccount = session !== null && !session.isStub;
  // What the link's page is titled: the saved Workspace's name, or the share's this was opened from.
  const [name, setName] = useState("");
  // Visible-but-gated: the button always shows, but an unconfigured build gets an
  // honest notice instead of a share affordance that can only fail.
  const configured = isSupabaseConfigured();
  // A vault in the session: Share waits for the confirmation, ticked again each time the dialog opens.
  const [vaultInSession, setVaultInSession] = useState(hasVaultDataset);
  const [publicConfirmed, setPublicConfirmed] = useState(false);

  // Re-open resets to the confirm view (never resume a stale success/error).
  useEffect(() => {
    if (open) {
      setPhase({ status: "confirm" });
      resetCopied();
      setVaultInSession(hasVaultDataset());
      setPublicConfirmed(false);
      const { savedWorkspace, originName } = useSceneSessionStore.getState();
      setName(savedWorkspace?.name ?? originName ?? "");
    }
  }, [open, resetCopied]);

  const needsConfirmation = vaultInSession && !publicConfirmed;

  const runShare = async () => {
    // Read again at the click: a vault that arrived while the dialog was open asks first too.
    if (!publicConfirmed && (vaultInSession || hasVaultDataset())) {
      setVaultInSession(true);
      return;
    }
    setPhase({ status: "pending" });
    const imported = importedDatasetsInScene();
    let datasets;
    try {
      if (withAccount && imported.length > 0) {
        const { client, userId } = await accountClient();
        datasets = await storeDatasetCopies(client, SHARED_FILES_BUCKET, userId, imported);
      }
    } catch (err) {
      console.debug("[share] could not store the imported files", err);
      setPhase({ status: "error", message: savedWorkspaceErrorMessage(err) });
      return;
    }
    try {
      const { slug } = await shareWorkspace({ forkedFrom, datasets, name });
      setPhase({
        status: "success",
        url: buildLink(slug),
        isFork: Boolean(forkedFrom),
        // A bundled sample is not left out: the visitor's browser downloads it from the app.
        filesLeftOut: !datasets && imported.some(isOwnImport),
      });
    } catch (err) {
      // Raw server text is for debugging only; the visitor reads a sentence.
      console.debug("[share] could not share", err);
      setPhase({ status: "error", message: shareErrorMessage(err) });
    }
  };

  const pending = phase.status === "pending";
  // Said before the link exists, so nobody publishes a Scene that opens without its graph.
  const ownFilesWillBeLeftOut =
    configured && !withAccount && phase.status === "confirm" && importedDatasetsInScene().some(isOwnImport);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Share2 className="h-4 w-4 text-violet-400" />
            Share this scene
          </DialogTitle>
          <DialogDescription>
            Creates a public link to a copy of this scene. Your scene stays editable.
          </DialogDescription>
        </DialogHeader>

        {!configured ? (
          <Alert>
            <TriangleAlert className="h-4 w-4" />
            <AlertDescription>
              Sharing isn&apos;t configured in this build.
            </AlertDescription>
          </Alert>
        ) : null}

        {configured && (phase.status === "confirm" || phase.status === "error") ? (
          <div className="space-y-1.5">
            <label htmlFor="share-name" className="text-xs font-medium text-slate-400">
              Name (optional)
            </label>
            <Input
              id="share-name"
              value={name}
              maxLength={MAX_SHARED_NAME_LENGTH}
              placeholder="Untitled scene"
              onChange={(event) => setName(event.target.value)}
            />
          </div>
        ) : null}

        {configured && vaultInSession && (phase.status === "confirm" || phase.status === "error") ? (
          <div className="flex items-start gap-2">
            <Checkbox
              id="share-public-confirmation"
              checked={publicConfirmed}
              onCheckedChange={(checked) => setPublicConfirmed(checked === true)}
              className="mt-0.5"
            />
            <label htmlFor="share-public-confirmation" className="text-xs text-slate-300">
              {PUBLIC_VAULT_CONFIRMATION}
            </label>
          </div>
        ) : null}

        {ownFilesWillBeLeftOut ? (
          <p className="text-xs text-slate-400">
            The files you imported won&apos;t be in this link, so it opens without them. Sign in to include them.
          </p>
        ) : null}

        {phase.status === "error" ? (
          <Alert variant="destructive">
            <TriangleAlert className="h-4 w-4" />
            <AlertDescription>{phase.message}</AlertDescription>
          </Alert>
        ) : null}

        {phase.status === "success" ? (
          <div className="space-y-2">
            <p className="text-xs text-slate-400">
              {phase.isFork
                ? "New link ready. The original stays unchanged."
                : "Your link is ready."}
            </p>
            {phase.filesLeftOut ? (
              <p className="text-xs text-slate-400">
                Your imported files aren&apos;t in this link, so it opens without them. Sign in to include them.
              </p>
            ) : null}
            <div className="flex items-center gap-2">
              <input
                readOnly
                value={phase.url}
                aria-label="Share link"
                className="flex-1 rounded border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-200"
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button
                size="sm"
                variant="ghost"
                onClick={() => copy(phase.url)}
                aria-label="Copy link"
                title="Copy link to clipboard"
              >
                {copied ? (
                  <Check className="size-4 text-green-500" />
                ) : (
                  <Copy className="size-4" />
                )}
              </Button>
            </div>
          </div>
        ) : null}

        <DialogFooter>
          {phase.status === "success" ? (
            <Button size="sm" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          ) : !configured ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              Close
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onOpenChange(false)}
                disabled={pending}
              >
                Cancel
              </Button>
              <Button size="sm" onClick={() => void runShare()} disabled={pending || needsConfirmation}>
                {pending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Sharing…
                  </>
                ) : phase.status === "error" ? (
                  "Try again"
                ) : (
                  "Share"
                )}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
