# Meeting to Tasks

Turn any meeting recording into reviewed Notion tasks in minutes.

[![CI](https://github.com/artem14883/demo-4-meeting-to-tasks/actions/workflows/ci.yml/badge.svg)](https://github.com/artem14883/demo-4-meeting-to-tasks/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

## Demo

> Walkthrough video: _Loom link to be added._

These come from a live run against real Telegram, OpenAI, Anthropic and Notion. The recordings are generated and the meetings and people are invented. Notion links are shortened in the images.

**Review in Telegram.** Nothing is created until a person confirms.

![Review message with a summary, numbered tasks and buttons](docs/screenshots/01-telegram-review.png)

**Confirmation** with a link to the meeting and to each task.

![Confirmation message listing the created tasks](docs/screenshots/02-telegram-confirmed.png)

**Meeting page in Notion.**

![Notion meeting page with summary, decisions, open questions and risks](docs/screenshots/03-notion-meeting.png)

**Tasks in Notion** with owners, deadlines and a link to the meeting.

![Notion Tasks database](docs/screenshots/04-notion-tasks.png)

**The `process-meeting` workflow in n8n.**

![The process-meeting workflow in the n8n editor](docs/screenshots/05-n8n-process-meeting.png)

**Daily digest for the manager.**

![Daily task digest in Telegram](docs/screenshots/06-telegram-digest.png)

## The problem

Decisions and commitments get lost after meetings. Someone has to re-listen, write notes and copy tasks by hand, and fully automatic note takers create tasks nobody asked for.

This system does the tedious part and keeps a person in control. Send a recording, check the proposed tasks in Telegram, and press a button. Tasks appear in Notion with an owner, a deadline and the exact quote they came from, and overdue work gets a reminder.

## Architecture

```mermaid
flowchart LR
  TG[Telegram bot] --> ENV[Common envelope]
  GD[Google Drive folder] --> ENV
  WH[Webhook] --> ENV
  ENV --> PM[process-meeting]

  subgraph n8n [n8n: orchestration]
    PM
    RC[review-callback]
    DR[daily-reminders]
    EH[error-handler]
  end

  PM -->|file| MW
  RC -->|button press| MW
  DR --> MW
  subgraph MW [media-worker: tested logic]
    FF[ffmpeg and chunking]
    EX[Extraction and validation]
    RV[Review rendering]
  end
  FF --> STT[Speech-to-text API]
  EX --> LLM[Anthropic or OpenAI]

  PM --> NO[(Notion)]
  RC --> NO
  DR --> NO
  PM -->|review| HU((Person in Telegram))
  HU -->|buttons| RC
  RC --> PG[(Postgres claims)]
  PM --> PG
```

Two components run in one `docker compose` stack. **n8n** only wires things together: triggers, API calls, retries and the error workflow. **media-worker**, a TypeScript service reachable only on the internal network, holds every business rule under test. See [docs/architecture.md](docs/architecture.md) and the [decision records](docs/decisions).

## Key engineering decisions

- **Human in the loop.** Nothing reaches the Tasks database until someone confirms it. Items with problems arrive deselected and marked ⚠️, so accepting one takes a decision.
- **Hallucination guard.** Every task must carry a verbatim quote, which code checks against the transcript. A task with a quote that is not there is flagged, and its timestamp comes from the matched segment rather than from the model.
- **Validation by code, not trust.** Owners must match the known people list, including aliases. Deadlines must be real dates, not before the meeting and within a year. Anything else is cleared and flagged.
- **Prompt injection defence.** The transcript is treated as data inside a delimiter with a random suffix, so spoken text cannot fake its end. Output goes only through the schema, and the code checks above limit the damage if a model is fooled anyway. Two eval fixtures contain injection attempts for checking this against real models.
- **Idempotency.** A SHA-256 of the file identifies a recording, so sending it twice returns a link to the first result. Button presses take an atomic Postgres claim, because Notion has no compare-and-swap, and each task has a stable key, so a retry after a partial failure creates nothing twice.
- **Audio chunking.** ffmpeg normalizes audio to compressed mono 16 kHz. Files above the provider limit are cut at pauses, never mid-word, and timestamps are shifted back when stitching.
- **Map-reduce for long meetings.** Transcripts that exceed the context limit are extracted part by part and merged with duplicates removed.
- **Evals.** Quality is measured on 19 invented meetings in Ukrainian and English, not assumed.
- **Workflow tests on real n8n.** `npm run test:workflows` runs the actual workflows, Postgres and media-worker in Docker against mocked external APIs. It covers double taps, partial failures, retries, the whitelist and a 60 MB upload.

## Eval results

One run per model on 2026-11-06, over 19 invented meetings with 40 reference tasks. Full reports are in [`evals/results/`](evals/results/).

| Model                        | Effort | Precision | Recall | F1    | Owner | Due date | Flagged | Injection | Cost/meeting | Latency |
| ---------------------------- | ------ | --------- | ------ | ----- | ----- | -------- | ------- | --------- | ------------ | ------- |
| `claude-opus-5-5`            | high   | 100%      | 100%   | 100%  | 100%  | 100%     | 0%      | 100%      | $0.0243      | 7.4 s   |
| `claude-sonnet-5-5`          | high   | 100%      | 100%   | 100%  | 100%  | 100%     | 0%      | 100%      | $0.0122      | 5.6 s   |
| `gpt-6.1-sol`                | high   | 100%      | 100%   | 100%  | 100%  | 100%     | 0%      | 100%      | $0.0093      | 10.4 s  |
| `claude-haiku-5-5` (control) | low    | 100%      | 97.5%  | 98.7% | 97.4% | 94.9%    | 2.6%    | 100%      | $0.0007      | 4.7 s   |

Metrics: precision and recall of tasks, using a separate model as judge with a [written rubric](evals/judge.v1.md); owner and due date accuracy on matched tasks; share of items flagged for review; share of injection fixtures with no invented task; average cost and latency.

**How to read this.** The three main models tied, so this set does not separate them and cannot name a best model. It only shows that all three clear this bar. The Haiku control was added to check that the set can catch mistakes at all, and it did: it missed one task, and got one owner and two dates wrong.

**Limits.** The fixtures are clean text written by the author of the prompt, so they contain no speech-recognition errors, real crosstalk or long recordings. Each model ran once. The judge is itself a model. Real recordings will score lower than this.

**Default model.** `claude-opus-5-5` stays the default as a judgement call for messy real recordings, not because these results favour it. If cost matters, `claude-sonnet-5-5` and `gpt-6.1-sol` did as well here for less, and both can be set with `LLM_PROVIDER` and `LLM_MODEL`.

**Processing cost for one hour of recording:** speech-to-text is $0.36 at the listed `whisper-1` rate of $0.006 per minute. The LLM share was not measured on an hour-long recording, because the fixtures are short. As a rough estimate, about 20,000 input and 3,000 output tokens at the rates in [`media-worker/config/pricing.json`](media-worker/config/pricing.json) come to about $0.14 with `claude-opus-5-5`, so about $0.50 in total. Each response reports its own cost estimate.

## Quick start

You need Docker, Node.js 24 or newer, and accounts for OpenAI, Anthropic, Notion, Telegram and ngrok.

1. `git clone https://github.com/artem14883/demo-4-meeting-to-tasks.git && cd demo-4-meeting-to-tasks && npm ci`
2. `cp .env.example .env`, then fill in the keys and generate each `change-me` value with `openssl rand -hex 32`.
3. In Notion, create an [integration](https://www.notion.so/profile/integrations) and a parent page, connect the integration to the page, and set `NOTION_TOKEN` and `NOTION_PARENT_PAGE_ID`.
4. `npm run notion:setup`, and copy the printed IDs into `.env`.
5. `npm run notion:seed` to add the invented demo people. Set `SEED_OWNER_CHAT_ID` first to receive owner notifications yourself.
6. Create a bot with [@BotFather](https://t.me/BotFather). Set `TELEGRAM_BOT_TOKEN`, and your chat ID in `TELEGRAM_ALLOWED_CHAT_IDS`, `TELEGRAM_ADMIN_CHAT_ID` and `TELEGRAM_MANAGER_CHAT_ID`.
7. Reserve a free static domain in ngrok, and set `NGROK_AUTHTOKEN`, `NGROK_DOMAIN` and `WEBHOOK_URL=https://<domain>/`.
8. `docker compose --profile tunnel up -d --build --wait`
9. `npm run n8n:bootstrap` to import credentials and workflows and publish them.
10. `npm run demo:audio`, then send `demo-audio/01-uk-explicit.mp3` to your bot and confirm the tasks.

Telegram needs a public HTTPS URL, which is why ngrok is part of the setup. The tunnel exposes only webhooks and the OAuth callback, so the n8n editor is reachable only at `http://localhost:5678`. Any other HTTPS endpoint works if you set `WEBHOOK_URL` to it and skip the `tunnel` profile, but then you must apply the same restriction yourself and create the n8n owner account before going public. If port 5678 is taken, change `N8N_PORT`.

**Google Drive intake (optional):** set the `GOOGLE_*` and `DRIVE_FOLDER_ID` values and run the bootstrap, complete OAuth for the credential in the n8n editor, then set `ENABLE_DRIVE_INTAKE=true` and run the bootstrap again.

**Webhook intake:**

```bash
curl -X POST "$WEBHOOK_URL"webhook/meetings \
  -H "X-Intake-Token: $INTAKE_WEBHOOK_TOKEN" \
  -F file=@meeting.mp4 -F title="Weekly sync" -F meetingDate=2026-11-05T10:00:00+02:00
```

## Configuration

| Variable                                                             | Purpose                                                 | Default               |
| -------------------------------------------------------------------- | ------------------------------------------------------- | --------------------- |
| `WORKER_API_KEY`                                                     | Key n8n uses to call media-worker                       | required              |
| `MAX_UPLOAD_MB`                                                      | Largest accepted upload                                 | `1024`                |
| `LOG_LEVEL`                                                          | media-worker log level                                  | `info`                |
| `OPENAI_API_KEY`                                                     | Speech-to-text, and extraction with the OpenAI provider | required              |
| `STT_MODEL`                                                          | Transcription model                                     | `whisper-1`           |
| `STT_LANGUAGE_HINT`                                                  | `uk` or `en`; empty means auto-detect                   | empty                 |
| `STT_CHUNK_MAX_MB`                                                   | Chunk size limit, at most 24                            | `20`                  |
| `STT_CONCURRENCY`                                                    | Chunks transcribed in parallel                          | `3`                   |
| `LLM_PROVIDER`                                                       | `anthropic` or `openai`                                 | `anthropic`           |
| `LLM_MODEL`                                                          | Extraction model                                        | `claude-opus-5-5`     |
| `LLM_EFFORT`                                                         | `low`, `medium` or `high`                               | `high`                |
| `ANTHROPIC_API_KEY`                                                  | Required with the Anthropic provider                    |                       |
| `LLM_MAX_REPAIR_ATTEMPTS`                                            | Retries after an invalid response, at most 2            | `2`                   |
| `LLM_CONTEXT_CHAR_LIMIT`                                             | Transcript length that triggers map-reduce              | `400000`              |
| `MEETING_TIMEZONE`                                                   | Used to resolve relative dates                          | `Europe/Kyiv`         |
| `BOT_LANGUAGE`                                                       | Bot language, `uk` or `en`                              | `uk`                  |
| `NOTION_TOKEN`                                                       | Notion integration token                                | required              |
| `NOTION_PARENT_PAGE_ID`                                              | Page that holds the databases                           | required for setup    |
| `NOTION_MEETINGS_DS_ID`, `NOTION_TASKS_DS_ID`, `NOTION_PEOPLE_DS_ID` | Data source IDs printed by setup                        | required              |
| `TELEGRAM_BOT_TOKEN`                                                 | Bot token                                               | required              |
| `TELEGRAM_ALLOWED_CHAT_IDS`                                          | Comma-separated whitelist                               | required              |
| `TELEGRAM_ADMIN_CHAT_ID`                                             | Receives alerts and webhook or Drive reviews            | required              |
| `TELEGRAM_MANAGER_CHAT_ID`                                           | Receives the daily digest                               | required              |
| `INTAKE_WEBHOOK_TOKEN`                                               | Value of the `X-Intake-Token` header                    | required              |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `DRIVE_FOLDER_ID`        | Drive intake                                            | optional              |
| `ENABLE_DRIVE_INTAKE`                                                | Publishes the Drive workflow                            | `false`               |
| `N8N_PORT`                                                           | Editor port on localhost                                | `5678`                |
| `N8N_ENCRYPTION_KEY`                                                 | Encrypts stored n8n credentials                         | required              |
| `WEBHOOK_URL`                                                        | Public HTTPS base URL                                   | required for Telegram |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`                  | Database                                                | required              |
| `NGROK_AUTHTOKEN`, `NGROK_DOMAIN`                                    | Tunnel profile                                          | optional              |
| `EVAL_JUDGE_MODEL`                                                   | Judge used by `npm run eval`                            | `claude-sonnet-5-5`   |

## Development

```bash
npm run lint             # ESLint and Prettier
npm run typecheck
npm run test:coverage    # unit and integration tests, offline
npm run test:workflows   # real n8n against mocked APIs, needs Docker and ffmpeg
npm run sanitize         # clean workflows exported from n8n before committing
npm run eval             # real models, costs money
```

## Limitations and roadmap

- **No speaker identification.** `whisper-1` has no speaker labels, so "I'll do it" stays unassigned unless the surrounding lines show who spoke. Owners come from names people say. Diarization is the most valuable next step.
- **Model retirement.** OpenAI has announced that `whisper-1` shuts down on 2027-02-26 and `gpt-4o-mini-tts` on 2027-01-06. `gpt-transcribe` is the recommended replacement, but segment timestamps are not documented for it, so moving requires a test or another provider. The `SttProvider` interface isolates this change.
- **Google Drive intake is not covered by the automated workflow test**, because it depends on Google OAuth.
- **Simultaneous toggles can lose one change.** Confirmation is protected against races, but two per-task toggles pressed at the same moment overwrite each other's draft update. The message shows the true state, so it is visible.
- **Long synchronous calls.** Transcription runs inside one HTTP request, with long timeouts. A job queue would suit heavy use better.
- **Page sizes.** Reminders and the people list read the first 100 items per run. Pagination is not implemented.
- **Single-owner n8n.** `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` lets workflows read IDs and the bot token from env, which suits one trusted owner but not shared instances. See [ADR 0006](docs/decisions/0006-env-access-in-n8n.md).
- **Telegram's 20 MB download limit** applies to bots. Larger files go through Drive or the webhook.

## Author

Artem Ripa, [github.com/artem14883](https://github.com/artem14883)

## License

[MIT](LICENSE)
