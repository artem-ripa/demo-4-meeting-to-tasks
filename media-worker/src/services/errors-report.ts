const MAX_ERROR_LENGTH = 300;

const SECRET_PATTERNS: readonly RegExp[] = [
  /\d{6,12}:[A-Za-z0-9_-]{20,}/g, // Telegram bot token, which n8n can echo inside a URL as bot<token>
  /\b(?:sk|ntn|secret)[-_][A-Za-z0-9_-]{10,}\b/g,
  /\bBearer\s+\S+/gi,
];
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const LONG_DIGITS = /\b\d{7,}\b/g;

export function redactErrorMessage(message: string): string {
  const withoutSecrets = SECRET_PATTERNS.reduce(
    (text, pattern) => text.replace(pattern, '[redacted]'),
    message,
  );
  const cleaned = withoutSecrets.replace(EMAIL, '[email]').replace(LONG_DIGITS, '[number]');
  return cleaned.length <= MAX_ERROR_LENGTH
    ? cleaned
    : `${cleaned.slice(0, MAX_ERROR_LENGTH - 1)}…`;
}

export interface ErrorReportInput {
  workflowName: string;
  nodeName: string;
  executionId: string;
  errorMessage: string;
}

/** The admin alert: where it failed and why, with credentials and personal data removed. */
export function renderErrorReport(input: ErrorReportInput): string {
  return [
    '🚨 Workflow failed',
    `Workflow: ${input.workflowName}`,
    `Node: ${input.nodeName}`,
    `Execution: ${input.executionId}`,
    `Error: ${redactErrorMessage(input.errorMessage)}`,
  ].join('\n');
}
