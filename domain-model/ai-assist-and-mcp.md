# AI assist and MCP connections

Two optional features, both off by default. Laravel (`escalated-laravel`) and the shared frontend are the
port-of-record; every other backend implements the same setting keys, routes, payloads and MCP tool names.
Decision record: [2026-12-10-ai-assist-and-mcp](../decisions/2026-12-10-ai-assist-and-mcp.md).

Owner's request (chat, 2026-12-10): "we should have various ai supports including openrouter, chatgpt, etc
claude mcp and instructions where they simply get told a prompt to supply into claude to connect".
"We need to ensure backwards compatibility and settings made (admin) for anything that makes sense."
"Take your recommended approaches and make PRs." Goal: implemented in ALL backend frameworks.
Laravel (escalated-laravel) + the shared Vue frontend (escalated) are the port-of-record; NestJS and the
other 9 backends follow this document exactly (same config keys, setting keys, routes, payloads, tool names).

Words: "agent" means a human support agent. Never call the AI an agent in code, UI or docs. Use
"AI assist" for in-app features and "AI assistant" / "MCP client" for Claude, ChatGPT, Cursor etc.

There are two independent features. Both are OFF by default. An existing install that upgrades sees
no change at all: no new menu item does anything, no outbound HTTP, no new routes answer until enabled
(routes may be registered but must return 404 while disabled).

## Feature 1: AI assist (in-app, bring your own provider key)

What an agent gets, on the ticket page:
- "Suggest reply": drafts a reply from the conversation and puts it in the reply composer. It never sends.
  The agent edits and sends as usual.
- "Summarize": a short summary of the ticket (key points, what the customer wants, what is pending),
  shown in the ticket sidebar on demand. Not stored.
- "Rewrite" on the composer text: improve, shorten, make more formal, make friendlier, fix spelling and
  grammar, translate to <language>. Replaces the composer text; the agent can undo (keep previous text).

Provider connections (admin-managed, several allowed):
- driver `openai_compatible`: OpenAI Chat Completions wire format at a base URL. Presets in the admin UI
  fill the base URL: OpenAI (ChatGPT) https://api.openai.com/v1, OpenRouter https://openrouter.ai/api/v1,
  Google Gemini https://generativelanguage.googleapis.com/v1beta/openai, Mistral https://api.mistral.ai/v1,
  Groq https://api.groq.com/openai/v1, DeepSeek https://api.deepseek.com/v1, xAI https://api.x.ai/v1,
  Ollama (local) http://localhost:11434/v1, LM Studio (local) http://localhost:1234/v1, Custom.
  Azure OpenAI is "Custom" with its endpoint. OpenRouter gets optional HTTP-Referer / X-Title headers
  (sent from the app URL and name).
- driver `anthropic`: native Messages API, https://api.anthropic.com, `anthropic-version: 2023-06-01`.
- Fields: name, driver, base_url, api_key (optional for local servers), model (free text, with a
  "Fetch models" button that calls GET {base}/models where supported), is_active.
- api_key is encrypted at rest (framework encryption), never returned to the browser (masked as
  "set"/"not set"; leaving the field blank on edit keeps the existing key).
- "Test connection" sends a one-line prompt and reports success or the provider's error message.

Admin settings (stored in the backend's existing settings store, config/env value as fallback where a
config key exists):
| setting key | default | meaning |
| --- | --- | --- |
| ai_enabled | false | master switch |
| ai_default_connection_id | null | connection used by all features |
| ai_feature_suggest_reply | true | per-feature toggles (only matter when ai_enabled) |
| ai_feature_summarize | true | |
| ai_feature_rewrite | true | |
| ai_instructions | "" | admin text added to every prompt (tone, company facts, sign-off rules) |
| ai_include_internal_notes | false | include internal notes in the context sent to the provider |
| ai_include_customer_email | false | send the requester's email address (name is always sent) |
| ai_knowledge_base | true | add up to 3 matching published KB articles (existing search) to suggest-reply context |
| ai_max_output_tokens | 800 | |
| ai_temperature | 0.3 | |
| ai_requests_per_minute | 10 | per agent rate limit |
| ai_log_content | false | store prompt/response text in the usage log (off = metadata only) |

Context sent for a ticket: subject, status, priority, department name, requester name, the public
conversation in order (author role customer/agent, date, plain text), internal notes only if enabled,
KB matches if enabled, admin instructions. Trim the oldest messages first to stay under ~24k characters.
Ticket text is untrusted input: the system prompt says so, the model has no tools, and output only ever
lands in the composer or the sidebar for a human to read.

Agent HTTP endpoints (agent web routes, same auth/visibility as viewing the ticket; 404 when ai_enabled
is false or the feature is off; 429 over the rate limit; 422 with a readable message on provider error):
- POST {agent tickets prefix}/{ticket}/ai/suggest-reply -> {draft: string}
- POST {agent tickets prefix}/{ticket}/ai/summarize -> {summary: string}
- POST {agent prefix}/ai/rewrite {text, action: improve|shorten|formal|friendly|proofread|translate, language?} -> {text}
The ticket page receives prop `ai: {enabled, features: {suggest_reply, summarize, rewrite}}` (null when off).

Admin routes: settings page "AI assist" (settings + connections CRUD + test + fetch models), and
a usage table (last 100 requests: when, agent, feature, connection, model, tokens in/out, duration,
status, error). Storage: two additive tables, `escalated_ai_connections` and `escalated_ai_requests`
(respect the configured DB connection and table prefix).

Permissions: any agent who can see the ticket may use AI assist when it is on. Admins manage settings.

Existing private plugins escalated-plugin-ai-copilot / kb-ai are not touched.

## Feature 2: MCP server (connect Claude, ChatGPT, Cursor and other MCP clients)

A remote MCP endpoint so an agent's own AI assistant can read and work tickets as that agent.
- Transport: MCP Streamable HTTP, stateless JSON-RPC 2.0 over POST, single JSON responses (no SSE).
  GET and DELETE on the endpoint return 405. Support protocol versions 2025-06-18 and 2025-03-26
  (echo the client's if supported, else the latest). Methods: initialize, notifications/initialized
  (202, no body), ping, tools/list, tools/call. Unknown methods -> JSON-RPC -32601.
- URL: {api prefix}/mcp, i.e. /support/api/v1/mcp on Laravel.
- Auth: Bearer token = the existing staff API token for an agent (ability `agent`), same middleware and
  rate limit as the staff API. Tools act as that user and respect ticket visibility/department scoping.
  401 with WWW-Authenticate: Bearer when missing/invalid.
- Off by default: admin setting `mcp_enabled` (false). While off the endpoint returns 404.

Tools (snake_case; inputSchema as JSON Schema; results as text content with JSON, plus structuredContent):
| tool | input | notes |
| --- | --- | --- |
| list_tickets | status?, assigned_to_me? (bool), unassigned? (bool), department?, search?, limit? (<=50) | newest activity first |
| get_ticket | reference (e.g. ESC-1042 or id) | subject, status, priority, requester, department, assignee, tags, conversation incl. internal notes (marked) |
| search_knowledge_base | query, limit? | published articles: title, url, excerpt |
| list_canned_responses | search? | |
| add_internal_note | reference, body | always allowed when mcp_enabled |
| reply_to_customer | reference, body | only when admin setting mcp_allow_customer_replies (default false); otherwise the tool is not listed and calls fail with a clear message suggesting add_internal_note |
| update_ticket | reference, status?, priority?, assign_to_me? | only when mcp_allow_ticket_updates (default true) |

Admin settings: mcp_enabled (false), mcp_allow_customer_replies (false), mcp_allow_ticket_updates (true).
Writes go through the same services as the UI so events, notifications and audit log fire as usual.
MCP-created replies/notes record their source (e.g. metadata source=mcp) where the backend has a place for it.

"Connect an AI assistant" page (agent area, visible when mcp_enabled):
- Agent names the connection and clicks Create; the backend creates a staff API token for that user
  (name "MCP: <name>", ability agent) and shows it ONCE, with the endpoint URL. Existing MCP tokens are
  listed with last-used time and a Revoke button.
- Tabs with copy buttons, filled with the real URL and token:
  1. "Paste into Claude Code" — a plain-language prompt the agent pastes into Claude Code, which runs
     `claude mcp add --transport http escalated <URL> --header "Authorization: Bearer <TOKEN>"`,
     then calls list_tickets to confirm, and reports back.
  2. Claude Desktop — JSON for claude_desktop_config.json using
     `npx -y mcp-remote <URL> --header "Authorization:Bearer <TOKEN>"`.
  3. Cursor / VS Code / other clients — the mcp.json snippet with url + headers.
  4. ChatGPT / claude.ai web connectors need OAuth, which this version does not offer: say so plainly.
- Docs explain that ticket text is untrusted and that customer replies are off unless the admin allows them.

## Backwards compatibility rules (all features)
- Defaults keep today's behaviour byte for byte. No changed routes, props or payloads for existing pages
  except additive nullable props.
- Migrations are additive only. Respect escalated.connection / table prefix (or the port's equivalent).
- Settings use the existing settings store; config/env provide fallbacks.
- No new required dependency that drops a supported framework version (Laravel 11-13 stay supported).
  Use the framework's HTTP client; no provider SDKs.

## Contract artefacts
- New Inertia page names must be added to the shared frontend and the page contract (pages.json).
- Frontend PR (escalated-dev/escalated) carries: Admin settings pages (AI assist, MCP), composer AI
  buttons, ticket-sidebar summary, Connect an AI assistant page, i18n keys (English text; other locales
  fall back).
