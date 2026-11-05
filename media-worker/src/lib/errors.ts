export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'BAD_REQUEST'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'PAYLOAD_TOO_LARGE'
  | 'MEDIA_PROCESSING_FAILED'
  | 'STT_FAILED'
  | 'LLM_FAILED'
  | 'EXTRACTION_INVALID'
  | 'INTERNAL_ERROR';

/** An expected failure, safe to return to the caller: its message must not contain user data. */
export class AppError extends Error {
  override readonly name = 'AppError';

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly statusCode: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export interface ErrorResponse {
  code: ErrorCode;
  message: string;
  requestId: string;
}
