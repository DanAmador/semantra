/**
 * The GraphQL queries the fetch with a token sends, and the shapes of their answers, written by
 * hand for the fields asked (GitHub's schema is public; these are checked against answers recorded
 * from it). Every value a query depends on goes in as a variable, never into the query text.
 *
 * What each asks for is what it costs: measured 2026-10-08, a pull request's own timeline costs 3
 * to 5 times its other fields, so cross-references are read on issues only, and 100 issues with
 * their timelines trip GitHub's resource limits, so issues come 50 a page.
 */

/** Who opened, was assigned or commented: a user, a bot, an organisation, a mannequin. */
export interface GqlActor {
  __typename: string;
  login: string;
  url: string;
  avatarUrl: string;
}

export interface GqlMilestone {
  number: number;
  title: string;
  url: string;
  state: "OPEN" | "CLOSED";
  dueOn: string | null;
  description: string | null;
}

export interface GqlLabel {
  name: string;
  color: string;
  description: string | null;
}

/** A pull request or an issue of some repository, as a reference names it. */
export interface GqlReference {
  number: number;
  repository: { nameWithOwner: string };
}

interface Nodes<T> {
  nodes: (T | null)[] | null;
}

export interface PageInfo {
  hasNextPage: boolean;
  endCursor: string | null;
}

export interface Connection<T> extends Nodes<T> {
  pageInfo: PageInfo;
}

const ACTOR = "__typename login url avatarUrl";
const MILESTONE = "number title url state dueOn description";

export interface GqlRelease {
  tagName: string;
  name: string | null;
  isDraft: boolean;
  isPrerelease: boolean;
  publishedAt: string | null;
  url: string;
  description: string | null;
}

export interface GqlRepository {
  nameWithOwner: string;
  description: string | null;
  url: string;
  stargazerCount: number;
}

export interface ReleasesAnswer {
  repository: GqlRepository & { releases: Connection<GqlRelease> };
}

/** The repository and a page of its releases, newest first. */
export const RELEASES_QUERY = `query($owner: String!, $name: String!, $first: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    nameWithOwner description url stargazerCount
    releases(first: $first, after: $after, orderBy: {field: CREATED_AT, direction: DESC}) {
      pageInfo { hasNextPage endCursor }
      nodes { tagName name isDraft isPrerelease publishedAt url description }
    }
  }
}`;

/** A commit of a window: its date, committer and headline tell when a pull request merged on GitHub landed. */
export interface GqlWindowCommit {
  oid: string;
  committedDate: string;
  committer: { name: string | null } | null;
  messageHeadline: string;
}

export interface GqlWindowPage {
  totalCount?: number;
  pageInfo: PageInfo;
  nodes: (GqlWindowCommit | null)[] | null;
}

/** Each alias `w<i>`: the base tag's ref, its compare with the head tag; `null` when GitHub has no such ref. */
export interface WindowsAnswer {
  repository: Record<string, { compare: { commits: GqlWindowPage } | null } | null>;
}

/** One page of a window as asked: the tags compared and, after the first, where it starts. */
export interface WindowPageAsk {
  base: string;
  head: string;
  /** The cursor the page starts after; none for the first page, which also asks the window's size. */
  after?: string;
}

/**
 * Many pages of many release windows in one request, alias `w<i>` for `asks[i]`: GitHub's compare
 * of `refs/tags/<base>` with `refs/tags/<head>`, 100 commits a page.
 */
export const windowsQuery = (asks: readonly WindowPageAsk[]): { query: string; variables: Record<string, string> } => {
  const variables: Record<string, string> = {};
  const declared: string[] = ["$owner: String!", "$name: String!"];
  const fields = asks.map((ask, index) => {
    variables[`b${index}`] = `refs/tags/${ask.base}`;
    variables[`h${index}`] = `refs/tags/${ask.head}`;
    declared.push(`$b${index}: String!`, `$h${index}: String!`);
    let after = "";
    if (ask.after !== undefined) {
      variables[`a${index}`] = ask.after;
      declared.push(`$a${index}: String!`);
      after = `, after: $a${index}`;
    }
    const size = ask.after === undefined ? "totalCount " : "";
    return `w${index}: ref(qualifiedName: $b${index}) { compare(headRef: $h${index}) { commits(first: 100${after}) { ${size}pageInfo { hasNextPage endCursor } nodes { oid committedDate committer { name } messageHeadline } } } }`;
  });
  return {
    query: `query(${declared.join(", ")}) {\n  repository(owner: $owner, name: $name) {\n    ${fields.join("\n    ")}\n  }\n}`,
    variables,
  };
};

export interface GqlPull {
  number: number;
  title: string;
  url: string;
  mergedAt: string | null;
  updatedAt: string;
  mergeCommit: { oid: string } | null;
  author: GqlActor | null;
  labels: Nodes<GqlLabel> | null;
  assignees: Nodes<GqlActor> | null;
  comments: Nodes<{ author: GqlActor | null }> | null;
  closingIssuesReferences: Nodes<GqlReference> | null;
  milestone: GqlMilestone | null;
}

export interface PullsAnswer {
  repository: { pullRequests: Connection<GqlPull> };
}

const PULL_FIELDS = `number title url mergedAt updatedAt
        mergeCommit { oid }
        author { ${ACTOR} }
        labels(first: 20) { nodes { name color description } }
        assignees(first: 10) { nodes { ${ACTOR} } }
        comments(first: 20) { nodes { author { ${ACTOR} } } }
        closingIssuesReferences(first: 10) { nodes { number repository { nameWithOwner } } }
        milestone { ${MILESTONE} }`;

/** Merged pull requests, most recently updated first: read so when no release bounds the window. */
export const PULLS_QUERY = `query($owner: String!, $name: String!, $first: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: MERGED, first: $first, after: $after, orderBy: {field: UPDATED_AT, direction: DESC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        ${PULL_FIELDS}
      }
    }
  }
}`;

/** A search's results: pull requests, and an empty object for anything else it found. */
export interface SearchPullsAnswer {
  search: Connection<Partial<GqlPull>>;
}

/**
 * Pull requests GitHub's search finds for `$q`: merged in a range of dates (`mergedSearch`), the
 * listing that holds exactly a window's (one by last update holds every old one a bot touched).
 * Search answers at most 1,000 results a query, so ranges are cut to fit (`searchCountsQuery`).
 */
export const SEARCH_PULLS_QUERY = `query($q: String!, $first: Int!, $after: String) {
  search(type: ISSUE, query: $q, first: $first, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      ... on PullRequest {
        ${PULL_FIELDS}
      }
    }
  }
}`;

/** Each alias `c<i>`: how many results search finds for `queries[i]`. */
export type SearchCountsAnswer = Record<string, { issueCount: number } | null>;

export const searchCountsQuery = (queries: readonly string[]): { query: string; variables: Record<string, string> } => {
  const variables = Object.fromEntries(queries.map((query, index) => [`q${index}`, query]));
  const declared = queries.map((_, index) => `$q${index}: String!`).join(", ");
  const fields = queries.map((_, index) => `c${index}: search(type: ISSUE, query: $q${index}, first: 1) { issueCount }`);
  return { query: `query(${declared}) {\n  ${fields.join("\n  ")}\n}`, variables };
};

export interface GqlCrossReference {
  isCrossRepository?: boolean;
  source?: { __typename: string; number?: number };
}

export interface GqlIssue {
  number: number;
  title: string;
  url: string;
  state: "OPEN" | "CLOSED";
  createdAt: string;
  closedAt: string | null;
  author: GqlActor | null;
  labels: Nodes<GqlLabel> | null;
  assignees: Nodes<GqlActor> | null;
  comments: (Nodes<{ author: GqlActor | null }> & { totalCount: number }) | null;
  milestone: GqlMilestone | null;
  closedByPullRequestsReferences: Nodes<GqlReference> | null;
  timelineItems: Nodes<GqlCrossReference> | null;
}

export interface IssuesAnswer {
  repository: { issues: Connection<GqlIssue> | null };
}

/** Issues updated since `$since` (all when null), most recently updated first, with what GitHub recorded about them. */
export const ISSUES_QUERY = `query($owner: String!, $name: String!, $first: Int!, $after: String, $since: DateTime) {
  repository(owner: $owner, name: $name) {
    issues(first: $first, after: $after, orderBy: {field: UPDATED_AT, direction: DESC}, filterBy: {since: $since}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number title url state createdAt closedAt
        author { ${ACTOR} }
        labels(first: 20) { nodes { name color description } }
        assignees(first: 10) { nodes { ${ACTOR} } }
        comments(first: 20) { totalCount nodes { author { ${ACTOR} } } }
        milestone { ${MILESTONE} }
        closedByPullRequestsReferences(first: 10) { nodes { number repository { nameWithOwner } } }
        timelineItems(itemTypes: [CROSS_REFERENCED_EVENT], first: 10) {
          nodes { ... on CrossReferencedEvent { isCrossRepository source { __typename ... on Issue { number } ... on PullRequest { number } } } }
        }
      }
    }
  }
}`;
