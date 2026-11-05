# 3. Postgres claims for atomicity

**Status:** accepted, 2026-11-05

**Context.** Telegram can deliver a double tap as two concurrent updates. Notion has no compare-and-swap, so "check the status, then create tasks" lets both pass. Separately, the n8n Error Trigger receives no input data from the failed run, so it cannot know which meeting or chat was involved.

**Decision.** Keep Notion as the source of truth, including drafts. Add a small `automation` database with two tables: `claims`, where the first `INSERT` wins, and `meeting_runs`, which maps an execution ID to its meeting and chat.

**Consequences.** Double taps, duplicate uploads and repeated reminder runs are prevented atomically, and the error handler can recover. The workflow test sends three simultaneous presses to prove it. Each task also has a `Task key`, so a retry after a partial failure creates nothing twice. The cost is one more small piece of state.
