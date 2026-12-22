# Security

## Reporting a vulnerability

Please use [GitHub private vulnerability reporting](https://github.com/artem-ripa/demo-4-meeting-to-tasks/security/advisories/new) rather than a public issue.

## Security model

This is a self-hosted portfolio project for a single trusted owner, not a multi-tenant service.

| Threat                           | Mitigation                                                                                                                                                        |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unauthorized Telegram users      | `TELEGRAM_ALLOWED_CHAT_IDS` whitelist enforced in media-worker. Others are ignored and only a hash of the sender is logged.                                       |
| Forged Telegram updates          | n8n verifies the secret token registered with the webhook.                                                                                                        |
| Unauthorized uploads             | Header authentication on the webhook, plus upload size limits.                                                                                                    |
| Public access to the n8n editor  | The tunnel's [traffic policy](ngrok/traffic-policy.yml) allows only webhooks and the OAuth callback. The editor stays on localhost.                               |
| Direct access to media-worker    | No published port, and an API key compared in constant time.                                                                                                      |
| Prompt injection in recordings   | Transcript treated as data inside an unpredictable delimiter, schema-only output, code validation of owners, dates and quotes, and a person approving every task. |
| Hallucinated tasks               | Quotes are verified against the transcript, and unverified items are flagged.                                                                                     |
| Malicious file names             | The client file name never touches the filesystem, and subprocesses run without a shell.                                                                          |
| Secrets or personal data in logs | Logs hold lengths, hashes and durations only. Provider error messages are not returned or logged.                                                                 |
| Secrets in admin alerts          | Error text is redacted for tokens, keys, emails and long numbers.                                                                                                 |
| Transcripts kept by n8n          | Successful execution data is not saved, and failed runs are pruned after 7 days.                                                                                  |
| Secrets in the repository        | Workflows are sanitized and checked in CI, and gitleaks scans the full history.                                                                                   |

## Known limits

- Environment access is enabled in n8n, so anyone with editor access can read secrets from env. Do not share the editor. See [ADR 0006](docs/decisions/0006-env-access-in-n8n.md).
- The Google OAuth callback is public alongside the webhooks, because the Drive intake needs it.
- Development dependencies have moderate advisories through ESLint's `minimatch`. They do not reach the production image, and `npm audit --omit=dev` is clean.
- Failed n8n executions can contain transcript text until they are pruned.
- Audio and transcripts are sent to the configured AI providers under their data policies.
