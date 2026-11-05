# 4. Business logic in media-worker

**Status:** accepted, 2026-11-05

**Context.** Button handling, message limits, localization and digests are real logic. In n8n Code nodes it would be untested, hard to review and duplicated between workflows.

**Decision.** Add stateless helper routes to media-worker, such as `/v1/review/apply` and `/v1/reminders/render`. They take data and return what to write or send, performing no I/O. Workflows only fetch, call and write. A test limits Code nodes to a few lines of mapping.

**Consequences.** The rules have unit tests with over 80% coverage. n8n remains a readable map of the process. Each helper is a network call, which is negligible at this volume.
