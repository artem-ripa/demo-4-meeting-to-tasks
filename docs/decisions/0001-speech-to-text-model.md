# 1. Speech-to-text model

**Status:** accepted, 2026-11-05

**Context.** Task timestamps need segment-level timing. In OpenAI's documentation, `whisper-1` returns segments through `verbose_json`, while its recommended successor `gpt-transcribe` documents no timestamps. OpenAI has announced that `whisper-1` shuts down on 2027-02-26.

**Decision.** Default to `whisper-1` behind an `SttProvider` interface, with the model set through `STT_MODEL`.

**Consequences.** Timestamps work today, at $0.006 per minute. The shutdown date is a known deadline, stated in the README. Migrating means testing `gpt-transcribe` or adding another provider, which touches one file. `whisper-1` has no speaker labels, so owners come only from names people say.
