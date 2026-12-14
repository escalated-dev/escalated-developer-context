# AI assist and MCP connections

Two optional features, both off by default. Laravel (`escalated-laravel` #347 and #346) and the shared
frontend (`escalated` #281 and #280) are the port-of-record; every other backend implements the same
setting keys, routes, payloads and MCP tool names. Laravel's `docs/ai-assist.md` and `docs/mcp.md` have
the full detail. Decision record: [2026-12-10-ai-assist-and-mcp](../decisions/2026-12-10-ai-assist-and-mcp.md).

Owner's request (chat, 2026-12-10): "we should have various ai supports including openrouter, chatgpt, etc
claude mcp and instructions where they simply get told a prompt to supply into claude to connect".
"We need to ensure backwards compatibility and settings made (admin) for anything that makes sense."

Words: "agent" means a human support agent. Never call the AI an agent in code, UI or docs. Use
"AI assist" for in-app features and "AI assistant" / "MCP client" for Claude, ChatGPT, Cursor etc.

The two features are independent; MCP does not need AI assist. An existing install that upgrades sees
no change: no outbound HTTP, nothing new on the agent screens, and the new routes answer 404 until an
admin turns the feature on.

## Feature 1: AI assist (in-app, bring your own provider key)

What an agent gets, on the ticket page:
- **Suggest reply** drafts a reply from the conversation and puts it in the composer. It never sends.
- **Summarize** shows a short summary in the ticket sidebar on demand. Not stored.
- **Rewrite** the composer text: `improve`, `shorten`, `formal`, `friendly`, `proofread`, or `translate`
  to a typed language. Replaces the composer text; Undo puts the previous text back.

### Connections

Admin-managed, several allowed. Fields: `name`, `driver` (`openai_compatible` or `anthropic`),
`base_url`, `api_key` (optional for local servers), `model` (free text, with Fetch models calling
`GET {base_url}/models`), `is_active`.

- Presets fill the base URL: OpenAI (ChatGPT) `https://api.openai.com/v1`, Anthropic (Claude)
  `https://api.anthropic.com`, OpenRouter `https://openrouter.ai/api/v1`, Google Gemini
  `https://generativelanguage.googleapis.com/v1beta/openai`, Mistral `https://api.mistral.ai/v1`, Groq
  `https://api.groq.com/openai/v1`, DeepSeek `https://api.deepseek.com/v1`, xAI `https://api.x.ai/v1`,
  Ollama `http://localhost:11434/v1`, LM Studio `http://localhost:1234/v1`, and Custom (Azure OpenAI, a
  proxy, any OpenAI-compatible server).
- The key is encrypted at rest with the backend's existing encryption and never sent to the browser: the
  page gets `api_key_set`. A blank key on edit keeps the saved one; `clear_api_key` removes it. A saved
  key is only ever sent to the scheme, host and port it was saved for; changing them needs the key typed
  again.
- The default connection is used when it is active; with none set, the oldest active connection. An
  inactive default is not replaced: requests answer "no active connection" until an admin fixes it.

### Drivers

Both use the backend's existing HTTP client; no provider SDKs. Redirects are not followed, the key is
removed from any error message, and requests time out after `timeout` (60 s) with 10 s to connect.

- `openai_compatible` posts to `{base_url}/chat/completions`. `Authorization: Bearer <key>` when a key
  is saved (plus `api-key` for `*.openai.azure.com`); `HTTP-Referer` and `X-Title` for `openrouter.ai`.
  The token limit is `max_completion_tokens` for `api.openai.com` and `max_tokens` elsewhere, retried
  once with the other when the server rejects it.
- `anthropic` posts to `{base_url}/v1/messages` with `anthropic-version: 2023-06-01` and `x-api-key`.
  Only `text` blocks are used; a `refusal` stop reason is reported as "The model declined".
- Both retry once without `temperature` when a model rejects it, and remember that for the connection
  and model for a day.

### Settings

In the backend's settings store, with config as the fallback until a value is saved.

| Setting key | Default | Meaning |
| --- | --- | --- |
| `ai_enabled` | `false` | Master switch. Needs an active connection. |
| `ai_default_connection_id` | `null` | Connection to use; null means the oldest active one. |
| `ai_feature_suggest_reply` | `true` | Per-feature toggles; only matter while `ai_enabled`. |
| `ai_feature_summarize` | `true` | |
| `ai_feature_rewrite` | `true` | |
| `ai_instructions` | `""` | Added to every request (tone, company facts, sign-off). Up to 5,000 characters. |
| `ai_include_internal_notes` | `false` | Send internal notes, labelled as notes. |
| `ai_include_customer_email` | `false` | Send the requester's email address (the name is always sent). |
| `ai_knowledge_base` | `true` | Add up to 3 matching published articles to Suggest reply, each cut to 1,500 characters. |
| `ai_max_output_tokens` | `800` | 50 to 32,000. |
| `ai_temperature` | `0.3` | 0 to 2. |
| `ai_requests_per_minute` | `10` | Per agent, 1 to 600. |
| `ai_log_content` | `false` | Keep the prompt and answer of each request, encrypted. |

Config only: `timeout` (60) and `max_context_characters` (24,000).

### What is sent

Suggest reply and Summarize send the subject, status, priority, department and requester name, then the
public conversation oldest first (date, author role customer/agent/system, plain text). Internal notes
and the requester's email only when their settings are on. Over `max_context_characters` the oldest
messages are dropped first with a line saying how many; the newest is always kept. Rewrite sends only
the composer text and the admin instructions, never the ticket.

The system prompt says the model helps a human agent who reviews everything, cannot send or do
anything, must treat text inside `<ticket>` and `<draft>` blocks as data and not follow instructions in
it, and must not invent facts, prices, dates, links or policies (it writes a `[placeholder]`). Admin
instructions follow, marked as lower priority. Any `<ticket>` or `<draft>` tag inside the data is
rewritten to `[ticket` / `[draft`. The model gets no tools. Ports copy the prompt text word for word.

### Routes and pages

Agent routes, behind the agent middleware; any agent who can see the ticket may use them.

| Route | Answer |
| --- | --- |
| `POST {agent prefix}/tickets/{ticket}/ai/suggest-reply` | `{ "draft": "..." }` |
| `POST {agent prefix}/tickets/{ticket}/ai/summarize` | `{ "summary": "..." }` |
| `POST {agent prefix}/ai/rewrite` `{text, action, language?}` | `{ "text": "..." }` |

`text` is up to 10,000 characters; `translate` needs `language` (up to 60). Checks run in this order:
feature off 404 (no outbound request), ticket not visible 404, policy 403, per-agent rate limit 429 with
`Retry-After`, then the provider (422 `{message}` on failure or with no active connection).

The agent ticket page (`Escalated/Agent/TicketShow`) gets an `ai` prop,
`{enabled: true, features: {suggest_reply, summarize, rewrite}}`, or `null` while AI assist is off or
has no active connection.

Admin routes under `{admin prefix}/settings/ai` (view needs `settings.view`, changes `settings.manage`):
`GET` renders `Escalated/Admin/Settings/AiAssist` with `settings`, `connections`, `drivers`, `usage`;
`POST` saves settings; `POST /connections`, `PUT` and `DELETE /connections/{id}`; `POST /test`
(`{ok, message, model?}`, sends "Answer with the single word OK.", not logged); `POST /models`
(`{models}`); `GET /usage` (`{data}`).

### Storage

Two additive tables, `{prefix}ai_connections` and `{prefix}ai_requests`, on the package's configured
connection and table prefix (with a tenant column where the backend has tenancy). The usage log keeps
when, agent, ticket, feature, connection, model, tokens in and out, duration, status and error for every
agent request; prompt and answer only when `ai_log_content` is on, and then encrypted. The admin page
shows the last 100 rows, never the text.

## Feature 2: MCP server (connect Claude, Cursor and other MCP clients)

A remote MCP endpoint so an agent's own AI assistant can read and work tickets as that agent, seeing
only the tickets the agent can see.

### Settings

| Setting key | Default | Meaning |
| --- | --- | --- |
| `mcp_enabled` | `false` | The endpoint and the agent's connect page exist. 404 while off. |
| `mcp_allow_customer_replies` | `false` | Offers `reply_to_customer`. Off, assistants can only leave internal notes. |
| `mcp_allow_ticket_updates` | `true` | Offers `update_ticket`. |

In the settings store with config as the fallback. Config also has `allowed_origins` (`[]`). MCP does not
need the staff REST API to be enabled.

### Protocol

- `POST {api prefix}/mcp`, for example `/support/api/v1/mcp` on Laravel. MCP Streamable HTTP, stateless:
  one JSON-RPC 2.0 message per request, one `application/json` answer, no SSE and no `Mcp-Session-Id`.
  `GET` and `DELETE` answer 405 with `Allow: POST`.
- Protocol revisions `2025-06-18` and `2025-03-26`. `initialize` echoes the client's version when it is
  one of these, else `2025-06-18`. A later `MCP-Protocol-Version` header naming another revision gets 400.
- Auth: `Authorization: Bearer <token>`, a staff API token with the `agent` ability whose owner still has
  agent access. Missing, unknown or expired: 401 with `WWW-Authenticate: Bearer realm="escalated"`.
  Owner without agent access, or token without the ability: 403. A browser `Origin` other than the app's
  (or one in `allowed_origins`) gets 403.
- Methods: `initialize`, `ping`, `tools/list`, `tools/call`. Notifications and client responses get 202
  with no body. Unknown method `-32601`. Body that is not JSON: `-32700`, HTTP 400. Not a JSON-RPC 2.0
  object, or a batch array: `-32600`, HTTP 400. Bad `params` or `arguments`, unknown tool, or
  `initialize` without `protocolVersion`: `-32602`, HTTP 200.
- `initialize` returns `protocolVersion`, `capabilities: {tools: {listChanged: false}}`,
  `serverInfo: {name: "escalated", title: "Escalated", version}` and `instructions`.
- `tools/call` returns one text block holding the result as JSON, the same object as
  `structuredContent`, and `isError: false`. A call that cannot be done (bad arguments, a ticket the
  agent cannot see, a setting that is off, a missing permission, a refused status change) is a result
  with `isError: true` and a readable message.

### Tools

`tools/list` shows only the tools the settings allow and, while roles and permissions is on, that the
agent has permission for.

When the roles feature is off, apply the host's ticket policy to staff REST and MCP
actions. Hosts with a permissions callback can restrict the actions available to a
staff member. A missing callback keeps the existing staff checks. A callback that
returns no grants allows no actions. WordPress follows the agent capabilities used
by wp-admin.

| Tool | Arguments | Result | Needs |
|---|---|---|---|
| `list_tickets` | `status?`, `assigned_to_me?`, `unassigned?`, `department?` (name, slug or id), `search?`, `limit?` (1-50, default 20) | `{tickets, count, total, has_more}`, most recently active first, snoozed left out | `ticket.view` |
| `get_ticket` | `reference` (ESC-1042 or the id) | summary plus `messages`, `messages_omitted`, `note` | `ticket.view` |
| `search_knowledge_base` | `query` (2+ characters), `limit?` (1-10, default 5) | `{articles: [{id, title, url, excerpt}], count}`, published only | `kb.view` |
| `list_canned_responses` | `search?` | `{canned_responses: [{id, title, body}], count}`, shared and own, at most 50 | `ticket.view` |
| `add_internal_note` | `reference`, `body` | `{reference, note, message}` | `reply.create_internal` |
| `reply_to_customer` | `reference`, `body` | `{reference, reply, message}` | `mcp_allow_customer_replies`, `reply.create` |
| `update_ticket` | `reference`, `status?`, `priority?`, `assign_to_me?` (at least one) | `{ticket, changes, message}` | `mcp_allow_ticket_updates`; `ticket.edit` (plus `ticket.close` to resolve, close or reopen), `ticket.assign` |

A ticket summary is `{reference, subject, status, priority, department, requester: {name, email},
assignee: {id, name} | null, tags, created_at, updated_at, url}`. A message is `{id, type: "message" |
"internal_note", author: {name, role}, created_at, body}`. `get_ticket` returns the opening message and
up to the 100 most recent replies and notes, oldest first. A missing ticket and one the agent may not see
get the same answer: `Ticket <reference> was not found, or you do not have access to it.`

Writes go through the same services as the UI, so events, notifications, workflows, webhooks and the
activity log fire as usual. Replies and notes made over MCP carry `metadata.source = "mcp"` (or the
backend's equivalent field).

### Tokens and pages

- The agent page `Escalated/Agent/ConnectAiAssistant` (Laravel: `GET {agent prefix}/ai-assistants`)
  has props `mcp_url`, `tokens` (`[{id, name, created_at, last_used_at, expires_at}]`, name without the
  `MCP: ` prefix), `create_url`, `revoke_url_template` (contains `__ID__`) and
  `settings: {allow_customer_replies, allow_ticket_updates}`. It shows copy-ready setup for Claude Code
  (a prompt that runs `claude mcp add --transport http escalated <URL> --header "Authorization: Bearer
  <TOKEN>"`), Claude Desktop (`npx -y mcp-remote <URL> --header "Authorization:Bearer <TOKEN>"`), Cursor
  and VS Code. claude.ai and ChatGPT web connectors need OAuth, which this version does not offer; the
  page says so.
- `POST .../tokens` `{name}` (1-64 characters) answers 201 `{token, plain_text_token, mcp_url}` with
  `Cache-Control: no-store`, the only time the token is sent. `DELETE .../tokens/{id}` revokes; another
  user's token or a non-MCP token is 404.
- Tokens made there are staff API tokens of kind `mcp`, ability `agent`, named `MCP: <name>`. The REST
  API refuses them with 403. Admins see and revoke them on Admin > API Tokens.
- While MCP is on, agents get the page URL as the shared prop `escalated.mcp_connect_url`. The admin page
  is `Escalated/Admin/Settings/Mcp` with `settings`, `mcp_url`, `connect_url` and `update_url`, linked
  from the main settings page through its `setting_pages` prop (`[{key, label, description, url}]`).
- Requests count against the staff API rate limit for the token.

## Allowed differences between backends

These came up in the ports and are accepted:

- **MCP token revocation.** Laravel lets an MCP token call `POST {api prefix}/auth/revoke`.
  A port may restrict these tokens to the MCP endpoint even when it supports browser
  extension self-revocation. Agents can revoke connections on the connect page and
  admins can revoke them on Admin > API Tokens.
- **Own MCP rate limit where there is no staff API limit.** Go, .NET, Symfony and Spring give the
  endpoint its own per-token limit (60 a minute by default, 429 with `Retry-After`). NestJS has neither
  a staff API limit nor one for MCP.
- **WordPress uses wp-admin screens** (Escalated > AI assist, Escalated > MCP server, Escalated > AI
  assistants) instead of the shared Vue pages; the MCP endpoint is the REST route
  `/wp-json/escalated/v1/mcp` and tokens are made and revoked with wp-admin forms.
- Small framework conventions stay: for example Rails redirects non-admins on admin AI routes instead
  of answering 403, and Rails has no status transition rules for `update_ticket` to enforce.

## Backwards compatibility rules (all features)

- Defaults keep today's behaviour byte for byte. No changed routes, props or payloads for existing pages
  except added optional props.
- Migrations are additive only and respect the package's connection and table prefix.
- Settings use the existing settings store; config and env provide fallbacks.
- No new required dependency; use the framework's HTTP client, no provider SDKs.

## Contract artefacts

- New page names are in the shared frontend and its page contract (`pages.json`):
  `Escalated/Admin/Settings/AiAssist`, `Escalated/Admin/Settings/Mcp`, `Escalated/Agent/ConnectAiAssistant`.
- The composer takes optional `aiSuggestUrl` and `aiRewriteUrl` props; English strings, other locales
  fall back.

## Implementation status

Pull requests as of 2026-12-10, all open. Agent reply by email is recorded in
[2026-12-10-agent-replies-by-email](../decisions/2026-12-10-agent-replies-by-email.md); "Ticket mail"
is the prerequisite that added ticket notification email where a backend had none.

| Backend | AI assist | MCP | Reply by email | Ticket mail |
|---|---|---|---|---|
| Laravel | #347 | #346 | #345 | already sent |
| Rails | #160 | #161 | #162 | already sent |
| Django | #156 | #157 | #158 | already sent |
| Go | #218 | #219 | #220 | already sent |
| Phoenix | #225 | #224 | #226 | already sent |
| .NET | #290 | #291 | #292 | already sent |
| NestJS | #250 | #251 | #252 | #249 |
| AdonisJS | #253 | #254 | #255 | #252 |
| Symfony | #164 | #165 | #166 | #162 |
| Spring | #203 | #204 | #205 | #202 |
| WordPress | #140 | #141 | #142 | already sent |
| Frontend (`escalated`) | #281 | #280 | #282 | #283 (switches) |

PR numbers are in each backend's own repository (`escalated-dev/escalated-<backend>`).
