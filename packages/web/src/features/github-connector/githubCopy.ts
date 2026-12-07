/**
 * The GitHub Connector's words: its pane in the Connector library and its node action. Each
 * sentence is one message with named slots (`fillMessage`), so nothing is glued together in code.
 * No em dashes.
 */
export const GITHUB_COPY = {
  checking: "Checking GitHub…",
  /** The address field, at the top of the pane whether connected or not. */
  address: "Repository address",
  addressPlaceholder: "github.com/owner/repo",
  addressSubmit: "Bring in",
  addressNotGithub: "Only GitHub repositories can be read for now.",
  addressInvalid: "That does not name a repository. Paste its address, like github.com/owner/repo.",
  /** Not connected: what an address can still bring in. */
  anonymousNote: "Public repositories work without connecting. Their pull requests are placed in releases by merge date.",
  connectFor: "Connect GitHub for exact placement and your private repositories.",
  notSetUp: "Private repositories need GitHub to be set up on this server.",
  /** The success toast's detail when the fetch went without a token. */
  placedByDate: "Placed in releases by merge date. Connect GitHub for exact placement.",
  connect: "Connect GitHub",
  /** Under the button: what connecting asks for. */
  connectSays: "GitHub asks for read-only access to the repositories you choose.",
  connectFailed: "GitHub could not be opened. Try again in a moment.",
  listing: "Listing your repositories…",
  listFailed: "Your repositories could not be listed. Try again in a moment.",
  listAgain: "Try again",
  /** The list of repositories, as a list. */
  repositories: "Your repositories on GitHub",
  filter: "Filter repositories",
  filterNone: "No repository matches “{term}”.",
  private: "Private",
  /** On a repository: what picking it does. */
  pick: "Bring {repo} into the Scene",
  addRepositories: "Add repositories on GitHub",
  disconnect: "Disconnect",
  noInstallations:
    "The GitHub App is not installed on any of your accounts yet. Install it on the repositories you want, then come back here.",
  install: "Install the GitHub App",
  noRepositories: "The GitHub App cannot see any repository yet. Add the ones you want on GitHub.",
  fetching: "Fetching {repo}…",
  connected: "{repo} is in the Scene, with a Timeline of its releases",
  /** The GitHub Datasets of this session, each with what can be fetched again. */
  inScene: "From GitHub in this Scene",
  refresh: "Refresh",
  refreshLabel: "Refresh {name}",
  loadOlder: "Load older releases",
  loadOlderLabel: "Load older releases of {name}",
  refreshed: "{repo} is up to date",
  olderLoaded: "Older releases of {repo} are in the Scene",
  loadCommits: "Load commits",
  commitsLoaded: "The commits of #{number} are in the Scene",
  fetchingCommits: "Fetching the commits of #{number}…",
  /** What went wrong, in words. */
  rateLimited: "GitHub asks to wait until {time}.",
  rateLimitedAnonymous: "Without a connection GitHub allows few requests an hour. Wait until {time}, or connect GitHub.",
  authLost: "GitHub no longer accepts this connection. Connect GitHub again.",
  notFound: "{repo} is private or does not exist. To read a private repository, connect GitHub and install the App on it.",
  failed: "{repo} could not be fetched from GitHub.",
} as const;
