import { LogIn } from "lucide-react";
import { toast } from "sonner";

import { closeSignInDialog, OPEN_IN_SEMANTRA_COPY, signInThroughHost, useOpenInSemantraStore } from "../openInSemantra";

import { LOGIN_COPY } from "@/pages/loginCopy";
import { SIGN_IN_PROVIDERS } from "@/shared/auth/signInProviders";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui";

/** Every embedded sign-in's one path; a sign-in that could not start says so. */
const start = async (provider: (typeof SIGN_IN_PROVIDERS)[number]) => {
  if (await signInThroughHost(provider)) toast.error(OPEN_IN_SEMANTRA_COPY.signInFailed);
};

/**
 * The host's sign-in, inside Obsidian (plugin spec §13, R24): the sign-in page's providers, each
 * opening the system browser, which brings the sign-in back. Open in Semantra's words while it
 * waits on the sign-in; neutral ones when the Account slot or the Save dialog opened it. Mounted by
 * `AppShell` when the app is embedded; the Dialog renders into the app's portal container there. A
 * provider can be pressed again: a sign-in that did not finish is simply started over.
 */
export const OpenInSemantraDialog = () => {
  const open = useOpenInSemantraStore((state) => state.signInOpen);
  const forOpenInSemantra = useOpenInSemantraStore((state) => state.pending);
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : closeSignInDialog())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <LogIn className="h-4 w-4" />
            {forOpenInSemantra ? OPEN_IN_SEMANTRA_COPY.title : OPEN_IN_SEMANTRA_COPY.neutralTitle}
          </DialogTitle>
          <DialogDescription>
            {forOpenInSemantra ? OPEN_IN_SEMANTRA_COPY.body : OPEN_IN_SEMANTRA_COPY.neutralBody}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          {SIGN_IN_PROVIDERS.map((provider) => (
            <Button key={provider} variant="outline" className="w-full" onClick={() => void start(provider)}>
              {LOGIN_COPY.providers[provider].start}
            </Button>
          ))}
        </div>
        <DialogFooter>
          <Button size="sm" variant="ghost" onClick={closeSignInDialog}>
            {OPEN_IN_SEMANTRA_COPY.cancel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
