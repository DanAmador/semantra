import {
  type FetchedIssue,
  type FetchedPull,
  type LabelRef,
  type ListedRelease,
  type ListedRepository,
  type MilestoneRow,
  type PersonRow,
} from "./flatten";
import type { GqlActor, GqlIssue, GqlMilestone, GqlPull, GqlReference, GqlRelease, GqlRepository } from "./graphqlQueries";

/**
 * Pure reading of GitHub's GraphQL answers (`graphqlQueries.ts`) into the same {@link FetchedPull}
 * and {@link FetchedIssue} REST's are read into (`flatten.ts`), so the bundle is made the same way
 * whichever API fetched it. Ids follow REST's naming, so a bundle refetched another way, or a pull
 * request's commits loaded over REST, name the same people.
 */

const present = <T>(nodes: readonly (T | null)[] | null | undefined): T[] => (nodes ?? []).filter((node): node is T => node !== null);

/** A person by their login; a bot as REST names it, `name[bot]`. */
export const graphqlPerson = (actor: GqlActor): PersonRow => {
  const login = actor.__typename === "Bot" && !actor.login.endsWith("[bot]") ? `${actor.login}[bot]` : actor.login;
  return { id: `person:${login}`, name: login, url: actor.url, avatarUrl: actor.avatarUrl };
};

/** Each person once, in the order they first appear. */
const peopleOf = (actors: readonly (GqlActor | null | undefined)[]): PersonRow[] => {
  const people = new Map<string, PersonRow>();
  for (const actor of actors) {
    if (!actor) continue;
    const person = graphqlPerson(actor);
    if (!people.has(person.id)) people.set(person.id, person);
  }
  return [...people.values()];
};

const milestoneOf = (milestone: GqlMilestone): MilestoneRow => ({
  id: `milestone:${milestone.number}`,
  name: milestone.title,
  number: milestone.number,
  state: milestone.state.toLowerCase(),
  ...(milestone.dueOn ? { dueOn: milestone.dueOn } : {}),
  description: milestone.description ?? "",
  url: milestone.url,
});

const labelsOf = (labels: GqlPull["labels"]): LabelRef[] =>
  present(labels?.nodes).map((label) => ({ name: label.name, color: label.color, description: label.description }));

/** The numbers of the references in `fullName` (`owner/repo`), each once. */
const numbersIn = (references: readonly (GqlReference | null)[] | null | undefined, fullName: string): number[] => [
  ...new Set(
    present(references)
      .filter((reference) => reference.repository.nameWithOwner.toLowerCase() === fullName.toLowerCase())
      .map((reference) => reference.number),
  ),
];

export const graphqlRepository = (repository: GqlRepository): ListedRepository => ({
  full_name: repository.nameWithOwner,
  description: repository.description ?? "",
  html_url: repository.url,
  stargazers_count: repository.stargazerCount,
});

export const graphqlRelease = (release: GqlRelease): ListedRelease => ({
  tag_name: release.tagName,
  name: release.name ?? "",
  draft: release.isDraft,
  prerelease: release.isPrerelease,
  published_at: release.publishedAt,
  body: release.description ?? "",
  html_url: release.url,
});

/** A merged pull request; the issues it closes are GitHub's own record, in `fullName` only. */
export const fetchedGraphqlPull = (pull: GqlPull, fullName: string): FetchedPull => ({
  number: pull.number,
  title: pull.title,
  url: pull.url,
  mergedAt: pull.mergedAt ?? "",
  mergeCommit: pull.mergeCommit?.oid ?? "",
  ...(pull.author ? { author: graphqlPerson(pull.author) } : {}),
  assignees: peopleOf(present(pull.assignees?.nodes)),
  labels: labelsOf(pull.labels),
  commenters: peopleOf(present(pull.comments?.nodes).map((comment) => comment.author)),
  closes: numbersIn(pull.closingIssuesReferences?.nodes, fullName),
  ...(pull.milestone ? { milestone: milestoneOf(pull.milestone) } : {}),
});

/**
 * An issue, with what GitHub recorded about it: the pull requests that close it, and the issues
 * and pull requests of `fullName` that mention it (its cross-referenced events).
 */
export const fetchedGraphqlIssue = (issue: GqlIssue, fullName: string): FetchedIssue => {
  const mentions = { issues: [] as number[], pulls: [] as number[] };
  for (const event of present(issue.timelineItems?.nodes)) {
    const number = event.source?.number;
    if (event.isCrossRepository !== false || number === undefined) continue;
    const list = event.source?.__typename === "PullRequest" ? mentions.pulls : event.source?.__typename === "Issue" ? mentions.issues : null;
    if (list && !list.includes(number) && !(list === mentions.issues && number === issue.number)) list.push(number);
  }
  return {
    number: issue.number,
    title: issue.title,
    url: issue.url,
    state: issue.state.toLowerCase(),
    createdAt: issue.createdAt,
    ...(issue.closedAt ? { closedAt: issue.closedAt } : {}),
    comments: issue.comments?.totalCount ?? 0,
    ...(issue.author ? { author: graphqlPerson(issue.author) } : {}),
    assignees: peopleOf(present(issue.assignees?.nodes)),
    labels: labelsOf(issue.labels),
    commenters: peopleOf(present(issue.comments?.nodes).map((comment) => comment.author)),
    ...(issue.milestone ? { milestone: milestoneOf(issue.milestone) } : {}),
    closedBy: numbersIn(issue.closedByPullRequestsReferences?.nodes, fullName),
    mentionedIn: mentions,
  };
};
