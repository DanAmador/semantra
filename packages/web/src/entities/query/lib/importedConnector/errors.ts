/** A problem with an imported file or dataset. The message is written for end users. */
export class ImportedFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportedFileError";
  }
}
