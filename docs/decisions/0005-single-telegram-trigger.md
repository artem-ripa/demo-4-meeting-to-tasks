# 5. One Telegram Trigger per bot

**Status:** accepted, 2026-11-05

**Context.** Telegram stores one webhook per bot. A second Telegram Trigger in another workflow would overwrite the first registration without any error.

**Decision.** `intake-telegram` holds the only trigger, subscribed to messages and callback queries, and hands button presses to `review-callback` as a sub-workflow.

**Consequences.** Updates cannot be lost to a webhook conflict. Telegram also requires public HTTPS, so local runs need a tunnel, provided as an optional compose profile.
