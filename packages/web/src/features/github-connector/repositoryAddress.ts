/**
 * The repository a person pasted, from any of the ways GitHub writes its address: the page's URL
 * (with `.git`, or deeper, a branch or a pull request), the clone URLs (`git@github.com:…`,
 * `ssh://`, `git://`), the bare `github.com/owner/repo`, or just `owner/repo`. Pure.
 */

export type RepositoryAddress =
  | { owner: string; repo: string }
  /** An address on another host (GitLab, Bitbucket): only GitHub is read for now. */
  | { problem: "not-github" }
  /** Nothing that names one repository. */
  | { problem: "not-a-repository" };

// GitHub's own rules: an owner is letters, digits and single dashes, never first; a repository
// name is letters, digits, `.`, `-` and `_`, never `.` or `..`.
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;

const GITHUB_HOSTS = new Set(["github.com", "www.github.com"]);

/** `owner/repo/…` read as the repository, its `.git` dropped; `null` when it names none. */
const fromPath = (path: string, deeper: boolean): { owner: string; repo: string } | null => {
  const parts = path.split("/").filter((part) => part !== "");
  // A bare `owner/repo` is exactly two parts; a GitHub page may go deeper (a branch, a pull).
  if (parts.length < 2 || (!deeper && parts.length !== 2)) return null;
  const owner = parts[0]!;
  const repo = parts[1]!.replace(/\.git$/i, "");
  if (!OWNER.test(owner) || !NAME.test(repo) || repo === "." || repo === "..") return null;
  return { owner, repo };
};

export const parseRepositoryAddress = (text: string): RepositoryAddress => {
  const address = text.trim();
  if (address === "") return { problem: "not-a-repository" };

  // The SSH clone address: `git@host:owner/repo.git`.
  const scp = /^[\w.-]+@([\w.-]+):(.+)$/.exec(address);
  if (scp) {
    if (!GITHUB_HOSTS.has(scp[1]!.toLowerCase())) return { problem: "not-github" };
    return fromPath(scp[2]!, false) ?? { problem: "not-a-repository" };
  }

  // A URL, with or without its scheme (`github.com/owner/repo`).
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? address : `https://${address}`;
  const looksLikeHost = /^[a-z][a-z0-9+.-]*:\/\//i.test(address) || /^[\w-]+(\.[\w-]+)+\//.test(address);
  if (looksLikeHost) {
    let url: URL;
    try {
      url = new URL(withScheme);
    } catch {
      return { problem: "not-a-repository" };
    }
    if (!GITHUB_HOSTS.has(url.hostname.toLowerCase())) return { problem: "not-github" };
    return fromPath(url.pathname, true) ?? { problem: "not-a-repository" };
  }

  // Just `owner/repo`.
  return fromPath(address, false) ?? { problem: "not-a-repository" };
};
