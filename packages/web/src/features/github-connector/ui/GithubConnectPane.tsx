import type { GitHubBundle, GithubAppStatusResponse } from "@semantra/core";
import { ExternalLink, Loader2 } from "lucide-react";
import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { GithubAuthError, GithubRateLimitError } from "../api/githubFetch";
import {
  disconnectGithub,
  githubAppStatus,
  githubInstallUrl,
  startGithubAuthorize,
  useGithubConnected,
} from "../auth/githubAuth";
import { fetchOlderReleases, fetchRepositoryBundle, refreshBundle } from "../bundle/fetchBundle";
import { GITHUB_COPY } from "../githubCopy";
import { importGithubBundle, isGithubDataset, readGithubBundle, replaceGithubBundle } from "../githubDataset";
import { githubProblem, toastGithubProblem } from "../githubProblem";
import { githubClient, withGithubAccess } from "../githubSession";
import { listGithubRepositories, type GithubRepositories, type GithubRepository } from "../repositories";
import { parseRepositoryAddress } from "../repositoryAddress";
import { buildReleaseTimeline } from "../timeline/releaseTimeline";

import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import type { ConnectPaneProps } from "@/features/connectors/connectPanes";
import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import { PANE_SUBHEAD } from "@/features/datasets/drawer/PaneFrame";
import { isEmbedded } from "@/shared/host/currentHost";
import { Button } from "@/shared/ui/primitives/button";
import { Input } from "@/shared/ui/primitives/input";

/** Above this many repositories, the list gets a filter. */
const FILTER_FROM = 8;

const SAYS = "text-[12.5px] leading-snug text-muted-foreground";
const LINK =
  "inline-flex items-center gap-1 rounded-sm text-[12.5px] font-medium text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** A line that something is under way, read out as it changes. */
const Working = ({ words }: { words: string }) => (
  <p role="status" data-github-working="" className={`flex items-center gap-1.5 ${SAYS}`}>
    <Loader2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 animate-spin" />
    {words}
  </p>
);

/** Where a person adds the App to more repositories, in a new tab. */
const InstallLink = ({ slug, label }: { slug: string | undefined; label: string }) =>
  slug ? (
    <a href={githubInstallUrl(slug)} target="_blank" rel="noopener noreferrer" data-github-install="" className={LINK}>
      {label} <ExternalLink aria-hidden="true" className="h-3 w-3" />
    </a>
  ) : null;

/** Not connected: one button to GitHub, and what it asks for. */
const ConnectGithub = ({ lead }: { lead?: string }) => {
  const [opening, setOpening] = useState(false);
  const connect = () => {
    setOpening(true);
    // Back to where the person is, with the drawer opened on this entry (`GithubCallbackPage`).
    startGithubAuthorize(`${window.location.pathname}${window.location.search}`).catch(() => {
      setOpening(false);
      toast.error(GITHUB_COPY.connectFailed);
    });
  };
  return (
    <div data-github-connect="" className="flex flex-col gap-2">
      {lead ? <p className={SAYS}>{lead}</p> : null}
      <Button type="button" size="sm" disabled={opening} onClick={connect} className="self-start max-sm:h-10">
        {GITHUB_COPY.connect}
      </Button>
      <p className={SAYS}>{GITHUB_COPY.connectSays}</p>
    </div>
  );
};

type Listing =
  | { state: "listing" }
  | { state: "failed"; message: string }
  | ({ state: "listed" } & GithubRepositories);

/** What is being fetched, and GitHub's progress words for it. */
interface Running {
  repo: string;
  words: string;
}

/** A fetch the pane runs: the Dataset it lands in, the bundle it was read from, and whether it went without a token. */
type Job = (
  onProgress: (words: string) => void,
) => Promise<{ datasetId: string; bundle: GitHubBundle; anonymous: boolean }>;

/** The repository a GitHub Dataset holds, `owner/repo`, else the Dataset's own name. */
const repositoryName = (datasetId: string, fallback: string): string =>
  readGithubBundle(datasetId)?.repository[0]?.name ?? fallback;

/**
 * The pane's fetches, one at a time: what is running with its progress words, and `run`, which
 * draws the Timeline from what a fetch brought and says how it went.
 */
const useGithubRuns = () => {
  const [running, setRunning] = useState<Running | null>(null);
  const run = async (repo: string, done: string, job: Job) => {
    setRunning({ repo, words: fillMessage(GITHUB_COPY.fetching, { repo }) });
    try {
      const { datasetId, bundle, anonymous } = await job((words) => setRunning({ repo, words }));
      // Orders can change with what was fetched: the Timeline is drawn again from the new bundle.
      buildReleaseTimeline(datasetId, bundle);
      toast.success(fillMessage(done, { repo }), anonymous ? { description: GITHUB_COPY.placedByDate } : undefined);
    } catch (error) {
      toastGithubProblem(error, repo);
    } finally {
      setRunning(null);
    }
  };
  return { running, run, busy: running !== null };
};

/**
 * The address field: any GitHub repository, pasted however GitHub writes it. Connected, it is
 * fetched with the token; otherwise (or when the App is not installed there) without one.
 */
const RepositoryAddressForm = ({ busy, onSubmit }: { busy: boolean; onSubmit: (owner: string, repo: string) => void }) => {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const problemId = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const address = parseRepositoryAddress(text);
    if ("problem" in address) {
      setProblem(address.problem === "not-github" ? GITHUB_COPY.addressNotGithub : GITHUB_COPY.addressInvalid);
      return;
    }
    setProblem(null);
    onSubmit(address.owner, address.repo);
  };
  return (
    <form data-github-address="" onSubmit={submit} className="flex flex-col gap-1.5" noValidate>
      <div className="flex gap-1.5">
        <Input
          aria-label={GITHUB_COPY.address}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? problemId : undefined}
          placeholder={GITHUB_COPY.addressPlaceholder}
          value={text}
          disabled={busy}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          onChange={(event) => {
            setText(event.target.value);
            if (problem) setProblem(null);
          }}
          className="h-9 min-w-0 flex-1 bg-card text-[13px] max-sm:h-10"
        />
        <Button type="submit" size="sm" disabled={busy || text.trim() === ""} className="h-9 shrink-0 max-sm:h-10">
          {GITHUB_COPY.addressSubmit}
        </Button>
      </div>
      {problem ? (
        <p id={problemId} role="alert" data-github-address-problem="" className="text-[12.5px] leading-snug text-destructive">
          {problem}
        </p>
      ) : null}
    </form>
  );
};

/** Connected: the repositories the App can read, each a shortcut for its address. */
const YourRepositories = ({
  slug,
  busy,
  onPick,
}: {
  slug: string | undefined;
  busy: boolean;
  onPick: (repository: GithubRepository) => void;
}) => {
  const [listing, setListing] = useState<Listing>({ state: "listing" });
  const [attempt, setAttempt] = useState(0);
  const [term, setTerm] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setListing({ state: "listing" });
    listGithubRepositories(githubClient(), controller.signal).then(
      (listed) => {
        if (!controller.signal.aborted) setListing({ state: "listed", ...listed });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        // A refused connection is forgotten there, and the pane goes back to Connect.
        const known = error instanceof GithubRateLimitError || error instanceof GithubAuthError;
        setListing({ state: "failed", message: known ? githubProblem(error, "").message : GITHUB_COPY.listFailed });
      },
    );
    return () => controller.abort();
  }, [attempt]);

  const words = term.trim().toLowerCase();
  const shown =
    listing.state === "listed"
      ? listing.repositories.filter((repository) => repository.fullName.toLowerCase().includes(words))
      : [];

  return (
    <div data-github-connected="" className="flex flex-col gap-3">
      {listing.state === "listing" ? (
        <Working words={GITHUB_COPY.listing} />
      ) : listing.state === "failed" ? (
        <div className="flex flex-col items-start gap-1.5">
          <p role="alert" data-github-list-failed="" className="text-[12.5px] leading-snug text-destructive">
            {listing.message}
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => setAttempt((count) => count + 1)}>
            {GITHUB_COPY.listAgain}
          </Button>
        </div>
      ) : listing.installations === 0 ? (
        <div data-github-no-installations="" className="flex flex-col items-start gap-1.5">
          <p className={SAYS}>{GITHUB_COPY.noInstallations}</p>
          <InstallLink slug={slug} label={GITHUB_COPY.install} />
        </div>
      ) : listing.repositories.length === 0 ? (
        <p className={SAYS}>{GITHUB_COPY.noRepositories}</p>
      ) : (
        <div className="flex flex-col gap-1.5">
          <h4 className={PANE_SUBHEAD}>{GITHUB_COPY.repositories}</h4>
          {listing.repositories.length > FILTER_FROM ? (
            <Input
              aria-label={GITHUB_COPY.filter}
              placeholder={GITHUB_COPY.filter}
              value={term}
              onChange={(event) => setTerm(event.target.value)}
              className="h-9 bg-card text-[13px] max-sm:h-10"
            />
          ) : null}
          {shown.length === 0 ? (
            <p role="status" className={SAYS}>
              {fillMessage(GITHUB_COPY.filterNone, { term: term.trim() })}
            </p>
          ) : (
            <ul
              aria-label={GITHUB_COPY.repositories}
              aria-busy={busy || undefined}
              data-github-repositories=""
              className="flex max-h-56 flex-col gap-0.5 overflow-y-auto overscroll-contain"
            >
              {shown.map((repository) => (
                <li key={repository.id}>
                  <button
                    type="button"
                    disabled={busy}
                    title={fillMessage(GITHUB_COPY.pick, { repo: repository.fullName })}
                    onClick={() => onPick(repository)}
                    className="flex w-full min-w-0 items-center gap-2 rounded-[7px] px-2 py-1 text-left hover:bg-primary/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 max-sm:py-2"
                  >
                    <span className="truncate text-[13px] font-medium text-foreground">{repository.fullName}</span>
                    {repository.private ? (
                      <span
                        data-github-private=""
                        className="inline-flex h-[18px] shrink-0 items-center rounded-full border border-border px-1.5 text-[10.5px] font-medium leading-none text-muted-foreground"
                      >
                        {GITHUB_COPY.private}
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {listing.state === "listed" && listing.installations > 0 ? (
          <InstallLink slug={slug} label={GITHUB_COPY.addRepositories} />
        ) : null}
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={disconnectGithub} className="max-sm:h-10">
          {GITHUB_COPY.disconnect}
        </Button>
      </div>
    </div>
  );
};

/** The GitHub Datasets of this session, each fetched again on asking. */
const GithubDatasets = ({ busy, onFetchAgain }: { busy: boolean; onFetchAgain: (datasetId: string, repo: string, older: boolean) => void }) => {
  const datasets = useImportedDatasetStore((state) => state.datasets);
  const githubDatasets = useMemo(
    () => [...datasets.values()].filter((dataset) => isGithubDataset(dataset.id)),
    [datasets],
  );
  if (githubDatasets.length === 0) return null;
  return (
    <section data-github-datasets="" className="flex flex-col gap-1.5">
      <h4 className={PANE_SUBHEAD}>{GITHUB_COPY.inScene}</h4>
      <ul className="flex flex-col gap-1.5">
        {githubDatasets.map((dataset) => {
          const repo = repositoryName(dataset.id, dataset.name);
          return (
            <li key={dataset.id} data-github-dataset={dataset.id} className="flex flex-col gap-1">
              <span className="truncate text-[13px] font-medium text-foreground">{dataset.name}</span>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  aria-label={fillMessage(GITHUB_COPY.refreshLabel, { name: dataset.name })}
                  onClick={() => onFetchAgain(dataset.id, repo, false)}
                  className="max-sm:h-10"
                >
                  {GITHUB_COPY.refresh}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  aria-label={fillMessage(GITHUB_COPY.loadOlderLabel, { name: dataset.name })}
                  onClick={() => onFetchAgain(dataset.id, repo, true)}
                  className="max-sm:h-10"
                >
                  {GITHUB_COPY.loadOlder}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

/**
 * The GitHub entry's pane in the Connector library (registered by `registerGithubConnector`):
 * a repository's address brings it into the Scene with a Timeline of its releases, connected or
 * not (without a connection, public repositories only, placed by merge date). Connected, the
 * repositories the App can read are listed as shortcuts; the GitHub Datasets of this session are
 * fetched again from here.
 */
export const GithubConnectPane = (_props: ConnectPaneProps) => {
  const [status, setStatus] = useState<GithubAppStatusResponse | null>(null);
  const connected = useGithubConnected();
  const { running, run, busy } = useGithubRuns();

  useEffect(() => {
    let live = true;
    void githubAppStatus().then((answer) => {
      if (live) setStatus(answer);
    });
    return () => {
      live = false;
    };
  }, []);

  const bringIn = (owner: string, repo: string) =>
    void run(`${owner}/${repo}`, GITHUB_COPY.connected, (onProgress) =>
      withGithubAccess(async ({ gh, exact, graphql, anonymous }) => {
        const bundle = await fetchRepositoryBundle(gh, { owner, repo, exact, graphql, onProgress });
        return { datasetId: await importGithubBundle(bundle), bundle, anonymous };
      }),
    );

  const fetchAgain = (datasetId: string, repo: string, older: boolean) =>
    void run(repo, older ? GITHUB_COPY.olderLoaded : GITHUB_COPY.refreshed, (onProgress) =>
      withGithubAccess(async ({ gh, exact, graphql, anonymous }) => {
        const current = readGithubBundle(datasetId);
        if (!current) throw new Error(fillMessage(GITHUB_COPY.failed, { repo }));
        const bundle = older
          ? await fetchOlderReleases(gh, current, { onProgress, exact, graphql })
          : await refreshBundle(gh, current, undefined, { onProgress, exact, graphql });
        await replaceGithubBundle(datasetId, bundle);
        return { datasetId, bundle, anonymous };
      }),
    );

  return (
    <div data-github-pane="" className="flex flex-col gap-3">
      <RepositoryAddressForm busy={busy} onSubmit={bringIn} />
      {running ? <Working words={running.words} /> : null}

      {status === null ? (
        <Working words={GITHUB_COPY.checking} />
      ) : connected && status.configured ? (
        <YourRepositories
          slug={status.slug}
          busy={busy}
          onPick={(repository) => bringIn(repository.owner, repository.name)}
        />
      ) : (
        <div data-github-anonymous="" className="flex flex-col gap-2">
          <p className={SAYS}>{GITHUB_COPY.anonymousNote}</p>
          {/* Inside another app Connect would send the host's own window to GitHub (F3). */}
          {isEmbedded() ? null : status.configured ? (
            <ConnectGithub lead={GITHUB_COPY.connectFor} />
          ) : (
            <p data-github-not-set-up="" className={SAYS}>
              {GITHUB_COPY.notSetUp}
            </p>
          )}
        </div>
      )}

      <GithubDatasets busy={busy} onFetchAgain={fetchAgain} />
    </div>
  );
};
