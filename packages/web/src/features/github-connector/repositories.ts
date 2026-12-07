import type { createGithubClient } from "./api/githubClient";
import { nextPageUrl } from "./api/paginate";

type Gh = ReturnType<typeof createGithubClient>;

/** A repository the GitHub App can read for this person. */
export interface GithubRepository {
  id: number;
  /** `owner/repo` */
  fullName: string;
  owner: string;
  name: string;
  private: boolean;
}

export interface GithubRepositories {
  /** How many installations of the App this person can reach: none means the App is installed nowhere they can see. */
  installations: number;
  repositories: GithubRepository[];
}

const PER_PAGE = 100;

const failed = (response: Response): Error => new Error(`GitHub request failed with status ${response.status}`);

/**
 * Every page of a list GitHub wraps in an object (`{ total_count, installations }`), following the
 * `Link` header only. `pages` (`paginate.ts`) wants a bare array, so the items are picked here.
 */
const allPages = async <Body, Item>(
  gh: Gh,
  first: { data?: Body; response: Response },
  pick: (body: Body) => readonly Item[],
  signal?: AbortSignal,
): Promise<Item[]> => {
  if (!first.data) throw failed(first.response);
  const items = [...pick(first.data)];
  let next = nextPageUrl(first.response.headers.get("link"));
  while (next) {
    signal?.throwIfAborted();
    const response = await gh.fetchPage(next, signal);
    if (!response.ok) throw failed(response);
    items.push(...pick((await response.json()) as Body));
    next = nextPageUrl(response.headers.get("link"));
  }
  return items;
};

/**
 * The repositories the GitHub App can read for the connected person: each installation they can
 * reach (`/user/installations`), then each one's repositories, in GitHub's order, once each.
 */
export const listGithubRepositories = async (gh: Gh, signal?: AbortSignal): Promise<GithubRepositories> => {
  const installations = await allPages(
    gh,
    await gh.client.GET("/user/installations", { params: { query: { per_page: PER_PAGE } }, signal }),
    (body) => body.installations,
    signal,
  );
  const seen = new Set<number>();
  const repositories: GithubRepository[] = [];
  for (const installation of installations) {
    const listed = await allPages(
      gh,
      await gh.client.GET("/user/installations/{installation_id}/repositories", {
        params: { path: { installation_id: installation.id }, query: { per_page: PER_PAGE } },
        signal,
      }),
      (body) => body.repositories,
      signal,
    );
    for (const repository of listed) {
      if (seen.has(repository.id)) continue;
      seen.add(repository.id);
      repositories.push({
        id: repository.id,
        fullName: repository.full_name,
        owner: repository.owner.login,
        name: repository.name,
        private: repository.private,
      });
    }
  }
  return { installations: installations.length, repositories };
};
