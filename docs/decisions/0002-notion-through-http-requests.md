# 2. Notion through HTTP Request nodes

**Status:** accepted, 2026-11-05

**Context.** Since API version `2025-09-03`, queries and page creation address data sources rather than databases. I could not confirm that n8n's built-in Notion node supports them.

**Decision.** Call Notion from HTTP Request nodes with the n8n Notion credential and a pinned `Notion-Version: 2026-03-11`. Configuration holds data source IDs, which the setup script prints.

**Consequences.** Workflows use the documented current API and do not depend on the node's pace of updates. Payloads are built by media-worker, which also keeps them within Notion's limits of 2000 characters per rich text item and 100 blocks per request.
