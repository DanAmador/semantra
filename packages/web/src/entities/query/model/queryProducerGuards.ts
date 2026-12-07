import type { Producer, SinkProducer } from "./namedQuery";

// A semantic sink: source-agnostic scoring over nodes already in the scene, as opposed to a
// single source's materializing semantic search.
export function isSinkProducer(producer: Producer): producer is SinkProducer {
  return producer.kind === "sink";
}
