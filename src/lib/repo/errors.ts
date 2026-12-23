export class NotFoundError extends Error {}
export class ValidationError extends Error {}
/** A file that is too big, empty, or not a type Orchestra takes. */
export class FileRefusedError extends ValidationError {
  constructor(
    readonly status: 400 | 413 | 415,
    readonly code: "invalid_file" | "file_too_large" | "unsupported_file_type",
    message: string,
  ) {
    super(message);
  }
}
/** File storage has no settings yet, or they are wrong. */
export class StorageNotReadyError extends Error {}
/** Someone else changed the row since the caller read it. */
export class ConflictError extends Error {}

/** An agent did something more often than its limit allows. */
export class RateLimitError extends Error {
  constructor(
    message: string,
    readonly retryAfterSeconds: number,
  ) {
    super(message);
  }
}

/** There are no bytes for this upload: they never arrived, or they were refused and removed. */
export class UploadMissingError extends ValidationError {
  constructor() {
    super("The file hasn't been uploaded yet. Send it to upload.url first.");
  }
}
