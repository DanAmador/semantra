import { CircleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { finishGithubAuthorize } from "./githubAuth";

import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { libraryConnectorId } from "@/features/datasets/library/libraryEntries";
import { Workbench } from "@/features/shell/workbench/Workbench";
import { ROUTES } from "@/shared/config/routes";
import { LoadingState } from "@/shared/ui/LoadingState";
import { Button } from "@/shared/ui/primitives/button";
import { Card, CardContent } from "@/shared/ui/primitives/card";

/** The GitHub entry's Connector id (`connectorEntries.ts`). */
const GITHUB_CONNECTOR_ENTRY_ID = "github";

const COPY = {
  title: "Connect GitHub",
  connecting: "Connecting GitHub…",
  failed: "GitHub could not be connected.",
  back: "Back to the Scene",
} as const;

/**
 * Where GitHub returns after the App is authorized or installed (`/connect/github`). It finishes
 * the authorization once, then goes back where the person started, with the Datasets drawer open
 * on the GitHub entry so they can pick a repository. A failure says why, with a way back.
 *
 * A Workbench page outside the Scene, like the sign-in page: GitHub's round trip reloads the app.
 */
export const GithubCallbackPage = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const [problem, setProblem] = useState<string | null>(null);
  // The code works once: StrictMode's second effect must not send it again.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    finishGithubAuthorize(new URLSearchParams(location.search)).then(
      ({ returnTo }) => {
        useDatasetsDrawerStore.getState().openEntry(libraryConnectorId(GITHUB_CONNECTOR_ENTRY_ID));
        navigate(returnTo, { replace: true });
      },
      (error: unknown) => {
        setProblem(error instanceof Error && error.message ? error.message : COPY.failed);
        // A reload must not send a used code again.
        navigate({ pathname: ROUTES.connectGithub }, { replace: true });
      },
    );
  }, [location.search, navigate]);

  return (
    <Workbench title={COPY.title}>
      <Card>
        <CardContent className="flex flex-col gap-5 p-6">
          {problem ? (
            <>
              <p
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/40 px-3 py-2.5 text-[13px] text-destructive"
              >
                <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {problem}
              </p>
              <Button asChild variant="outline" className="self-start">
                <Link to={ROUTES.scene}>{COPY.back}</Link>
              </Button>
            </>
          ) : (
            <LoadingState message={COPY.connecting} className="justify-center py-8" />
          )}
        </CardContent>
      </Card>
    </Workbench>
  );
};
