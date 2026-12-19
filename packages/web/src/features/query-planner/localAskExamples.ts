/**
 * Example questions per kind for the free helper (`localAsk.ts`): the question is embedded and
 * compared with these, nearest wins. About twenty each, in the ways people word them, with names
 * of people and things so the model learns the shape, not the nouns.
 */

export type LocalAskKind = "connected" | "around";

export const LOCAL_ASK_EXAMPLES: Readonly<Record<LocalAskKind, readonly string[]>> = {
  connected: [
    "how is Ada connected to Babbage",
    "how are Ada and Babbage connected",
    "what is the path between Ada and Babbage",
    "show the path from Ada to Babbage",
    "how do I get from Ada to Babbage",
    "find the route between Ada and Babbage",
    "is Ada linked to Babbage",
    "how is the login page related to the database",
    "what connects Ada with Babbage",
    "show me how Ada relates to Babbage",
    "path from the report to the invoice",
    "connection between the server and the client",
    "trace a route from Ada to Babbage",
    "how does the parser reach the compiler",
    "what links Ada and Babbage together",
    "draw the link between Ada and Babbage",
    "how are these two things connected",
    "shortest path between Ada and Babbage",
    "how is Ada tied to Babbage",
    "is there a way from Ada to Babbage",
  ],
  around: [
    "what is around Ada",
    "what is near Ada",
    "show me what surrounds Ada",
    "what is connected to Ada",
    "who are Ada's neighbours",
    "what is next to the login page",
    "show everything around the database",
    "what is close to Ada",
    "what is linked to Ada",
    "show the neighbours of Ada",
    "what is nearby the server",
    "tell me about Ada and what touches it",
    "what surrounds the report",
    "what is Ada related to",
    "what is in the neighbourhood of the parser",
    "show what is attached to Ada",
    "what does Ada link to",
    "everything one step from Ada",
    "what is about Ada",
    "show things around Ada",
  ],
};
