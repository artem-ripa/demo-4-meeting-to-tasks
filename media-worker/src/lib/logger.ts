import type { LoggerOptions } from 'pino';

/**
 * Request bodies are never logged. The redaction list is a second line of defence
 * in case a header or field reaches a log call by accident.
 */
export function loggerOptions(level: string): LoggerOptions {
  return {
    level,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers["x-api-key"]',
        'headers.authorization',
        'headers["x-api-key"]',
        '*.transcript',
        '*.text',
        '*.sourceQuote',
        '*.apiKey',
      ],
      censor: '[redacted]',
    },
  };
}
