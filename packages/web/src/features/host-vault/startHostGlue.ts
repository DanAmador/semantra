import { startFollowActiveNote } from "./hostActiveNote";
import { startHostCommands } from "./hostCommands";
import { HOST_GLUE, type HostGlue } from "./hostGlue";
import { startHostTheme } from "./hostTheme";
import { startHostVaultSync } from "./hostVaultSync";
import { startHoverPreview } from "./hoverPreview";
import { startAuthReturn } from "./openInSemantra";
import { startSimilarNotes } from "./similarNotes";
import { stopTaskRunners } from "./stopTaskRunners";
import { startVaultNodeActions } from "./vaultNodeAction";
import { startShownMemory } from "./vaultShown";

import { stopHostEmbedRunner } from "@/entities/query/lib/importedConnector/hostEmbedRunner";
import { isLocalOnly } from "@/shared/auth/localOnly";


/** Similar's Worker (ticket 022) starts on first use; it ends when the app leaves the host, last of all. */
const endHostEmbedding: HostGlue = (host) => () => stopHostEmbedRunner(host);

/**
 * Every piece of the app's side of a host, in the order they start (plugin spec §3). Imported once,
 * for its effect, by `embed/mountSemantra.tsx`, the one embedded entry (both plugin editions).
 */
if (HOST_GLUE.length === 0) {
  // The task runners' Workers end second to last, once nothing that stops after them can ask them for more.
  HOST_GLUE.push(endHostEmbedding, stopTaskRunners, startHostVaultSync, startShownMemory, startFollowActiveNote, startVaultNodeActions, startSimilarNotes, startHoverPreview, startHostTheme);
  // Sign-in returns (ticket 012), never in the local-only public plugin (ticket 292).
  if (!isLocalOnly) HOST_GLUE.push(startAuthReturn);
  HOST_GLUE.push(startHostCommands);
}
