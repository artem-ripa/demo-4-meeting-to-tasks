# 6. Environment access in n8n

**Status:** accepted, 2026-11-05

**Context.** Committed workflows must contain no real IDs, so they read them from env through `$env`. Sending Telegram messages with a dynamic inline keyboard needs an HTTP Request node, and the Telegram credential cannot authenticate those requests because the token is part of the URL.

**Decision.** Set `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` explicitly, and read the bot token from env in those nodes.

**Consequences.** Workflow JSON stays free of instance data, and the sanitizer can enforce that. Anyone with editor access can read env values, so this suits one trusted owner only. Because n8n errors can echo a URL, the error handler redacts tokens before alerting. A shared deployment would need a sending proxy that holds the token.
