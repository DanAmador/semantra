/** What the server answered when it refused: its message in plain words, and the code that says which refusal it is. */
export class ServerError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ServerError";
  }
}
