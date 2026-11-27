/** Base class of every error an LlmClient throws on purpose; the message is shown to users. */
export class LlmError extends Error {
  override readonly name: string = "LlmError";
}

/** The provider did not answer within the client's timeout. */
export class LlmTimeoutError extends LlmError {
  override readonly name = "LlmTimeoutError";
}

/** The provider rejected the request or could not be reached; `status` is unset for connection errors. */
export class LlmApiError extends LlmError {
  override readonly name = "LlmApiError";

  constructor(
    message: string,
    readonly status: number | undefined,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/**
 * The provider answered, but not with JSON matching the expected fields. `raw` is the
 * response body, so the worker can still store it on the failed attempt.
 */
export class LlmSchemaError extends LlmError {
  override readonly name = "LlmSchemaError";

  constructor(
    message: string,
    readonly raw: unknown,
  ) {
    super(message);
  }
}
