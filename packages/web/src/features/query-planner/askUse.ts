/**
 * How much of the month a person has used, in words. Roughly on purpose: what one question uses depends
 * on how much is read and written to answer it, so a count of questions left would be a guess.
 */
const STEPS: ReadonlyArray<[upTo: number, words: string]> = [
  [0, "Nothing used yet this month"],
  [0.12, "A little of this month used"],
  [0.29, "About a quarter of this month used"],
  [0.41, "About a third of this month used"],
  [0.58, "About half of this month used"],
  [0.7, "About two thirds of this month used"],
  [0.85, "About three quarters of this month used"],
  [0.9999, "Almost all of this month used"],
];

export const shareInWords = (share: number): string => STEPS.find(([upTo]) => share <= upTo)?.[1] ?? "All of this month used";

/** The day the month's use starts again, as the server counts it: in UTC. */
export const startsAgain = (now = new Date()): string =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
