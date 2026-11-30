# CRM "Ask Sush" panel — Design Notes

Last updated: 2026-11-30

## What changed

### 2026-11-30
- The CRM page's chat gets its own request context, `crmContext` (`src/lib/agent.ts`), instead of the full chat context from `buildContext`. `runConfig` returns it for CRM threads (`src/lib/sessions.ts`, the `if (crm)` branch after the message expansions).
- System prompt is `CRM_SECTION` plus `CRM_SEARCH_TIPS` (filter by date for questions about a period, read a record only when the search result lacks something).
- Tools offered from the start: `ask_user` (when enabled), `crm_search`, `crm_read`, `crm_write`, `crm_log`, `crm_view_propose`, and any @-mentioned connector.
- Deferred (listed by name, loaded with `tools_load`): `web_search` / `web_fetch` (`CRM_LAZY`) and the mail and calendar connectors. Before, those connectors were offered in full on every step.
- Left out: memory and its tools, past chats, skills, the design system, images, docs, artifacts, slides, maps, flights, weather, the board, app tools, workflows and to-dos.
- `buildContext` lost its `crm` option, since only the CRM page used it.

## Why

A one-line pipeline question on grok-4.7 took 3 steps and sent 36.7K input tokens, about 5.5 cents. Each step carried about 12.8K tokens of setup that the question didn't use: the user's whole memory file, every chat section, every tool definition and the Gmail and Calendar tool schemas. The panel answers questions about records already on screen, so it needs the CRM tools and little else. Web search, mail and calendar are still needed by the record drawer's Enrich, Catch up and Next step buttons, so they remain available and are loaded only on the turns that use them.

Trade-offs: the panel no longer sees the user's memory, so "in my voice" drafts know less about the user. Turning a result into a doc or chart now means opening a normal chat. A button that needs web search or mail costs one extra step for `tools_load`. The date-filter tip addresses the other cost driver: the model listed every deal, then searched again with a filter.

## What makes it stand out

- The tool list and system prompt contain no per-request values, so the prompt cache prefix is the same for every CRM question.
- Deferral uses the existing `tools_load` mechanism (`crates/sush-core/src/agent/deferred.rs`), so the record buttons' instructions still work without changes.
- `@crm` in an ordinary chat is unchanged: the full chat context plus the CRM tools.
- When web search is off in Settings, the panel leaves it out entirely instead of listing it as loadable.
