# Architecture

## Components

| Component             | Responsibility                                                             | State                     |
| --------------------- | -------------------------------------------------------------------------- | ------------------------- |
| n8n                   | Triggers, calling APIs in order, the error workflow                        | Its own Postgres database |
| media-worker          | Audio processing, transcription, extraction, validation, message rendering | None                      |
| Notion                | Source of truth: meetings, drafts, tasks, people                           | Meetings, Tasks, People   |
| Postgres `automation` | What Notion cannot do atomically                                           | `claims`, `meeting_runs`  |

## Workflows

| Workflow          | Trigger                                    | What it does                                                            |
| ----------------- | ------------------------------------------ | ----------------------------------------------------------------------- |
| `intake-telegram` | Telegram Trigger, the only one for the bot | Classifies updates, downloads files, routes button presses              |
| `intake-drive`    | Google Drive polling                       | Downloads new files                                                     |
| `intake-webhook`  | Webhook with header auth                   | Validates and acknowledges uploads                                      |
| `process-meeting` | Sub-workflow                               | Deduplicates, transcribes, extracts, stores the draft, sends the review |
| `review-callback` | Sub-workflow                               | Toggles, confirmation, task creation, owner notices                     |
| `daily-reminders` | Schedule at 09:00 Europe/Kyiv              | Personal reminders and a manager digest                                 |
| `error-handler`   | Error Trigger                              | Admin alert, status update, user message, claim release                 |

All three intakes produce the same envelope: `source`, `fileName`, `mimeType`, `meetingDate`, `title`, `submittedBy`, `replyChatId`, and the binary `file`.

## Processing a recording

```mermaid
sequenceDiagram
  participant U as User
  participant N as n8n
  participant W as media-worker
  participant D as Notion
  participant P as Postgres

  U->>N: Recording
  N->>D: Meeting with this hash?
  alt Already processed
    N->>U: Link to the existing meeting
  else New
    N->>P: Claim file hash
    N->>D: Create meeting, status Processing
    N->>D: Read People
    N->>W: POST /v1/transcribe
    N->>W: POST /v1/extract
    N->>W: POST /v1/review/start
    N->>D: Save summary, cost, draft, status Pending review
    N->>U: Review message with buttons
  end
```

## Reviewing

```mermaid
sequenceDiagram
  participant U as User
  participant N as n8n
  participant W as media-worker
  participant D as Notion
  participant P as Postgres

  U->>N: Button press
  N->>D: Load meeting and draft
  N->>W: POST /v1/review/apply
  alt Toggle
    N->>D: Save draft
    N->>U: Edit the message
  else Confirm
    N->>P: Claim the meeting
    Note over N,P: A second press loses the claim and stops here
    loop Each selected task
      N->>D: Find by Task key, create if absent
    end
    N->>W: POST /v1/review/finish
    N->>D: Status Done
    N->>U: Links, and notices to owners
  end
```

## Extraction pipeline

1. **Prepare.** Resolve the meeting day in `MEETING_TIMEZONE`, and build a 21-day calendar so the model does not do weekday arithmetic.
2. **Split if needed.** Transcripts over `LLM_CONTEXT_CHAR_LIMIT` are split on segment boundaries for map-reduce.
3. **Call the model** using structured output with a JSON Schema generated from the zod schema, which is the single source of truth.
4. **Repair.** Invalid JSON or a schema violation triggers up to two retries that state what was wrong, then a controlled error.
5. **Validate in code.** Owners, dates and quotes are checked. Unsupported values are cleared and the item is flagged.

## Failure behaviour

| Failure                                             | Result                                                                                                                                    |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Provider returns 429, 5xx or a network error        | Retried with exponential backoff and jitter                                                                                               |
| Provider returns another 4xx, or quota is exhausted | Fails immediately with a typed error                                                                                                      |
| Processing fails                                    | Admin alert, meeting marked `Failed`, claim released, so re-uploading works                                                               |
| Confirmation fails halfway                          | Admin alert, meeting stays `Pending review`, claim released. Pressing again finds existing tasks by `Task key` and creates only the rest. |
| One owner notification fails                        | The others still go out                                                                                                                   |

## media-worker API

Every route except `/health` requires the `x-api-key` header. Errors share one format: `{ code, message, requestId }`.

| Route                       | Purpose                                                          |
| --------------------------- | ---------------------------------------------------------------- |
| `GET /health`               | Liveness and ffmpeg check                                        |
| `POST /v1/transcribe`       | Multipart file to transcript, cost and chunk count               |
| `POST /v1/extract`          | Transcript to validated extraction, with prompt version and cost |
| `POST /v1/telegram/update`  | Classifies an update and applies the whitelist                   |
| `POST /v1/people/parse`     | Notion pages to participants and directory                       |
| `POST /v1/review/start`     | Extraction to Notion writes and the review message               |
| `POST /v1/review/parse`     | Parses callback data                                             |
| `POST /v1/review/apply`     | Applies a button press to the draft                              |
| `POST /v1/review/finish`    | Closing writes and owner notices                                 |
| `POST /v1/reminders/render` | Due tasks to reminders and a digest                              |
| `POST /v1/messages/render`  | Localized bot messages                                           |
| `POST /v1/errors/render`    | Redacted admin alert                                             |
