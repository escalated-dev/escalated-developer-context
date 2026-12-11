# 2026-12-10: AI assist and MCP connections are optional core features

## Status

Accepted. Laravel (`escalated-laravel` #347 and #346) and the shared frontend (`escalated` #281 and
#280) are the port-of-record, and all eleven backends have both features open as PRs; see
[Implementation status](../domain-model/ai-assist-and-mcp.md#implementation-status).

## Context

The owner wants Escalated to work with the AI tools support teams already pay for: provider keys
(OpenRouter, OpenAI/ChatGPT and other OpenAI-compatible APIs, Anthropic) and assistants such as Claude
that connect over the Model Context Protocol (MCP). Connecting an assistant should take one step: the
agent copies a prompt or command that Escalated fills in and pastes it into the assistant.

Nothing usable exists today. Two private plugins (`escalated-plugin-ai-copilot`, `escalated-plugin-kb-ai`)
were drafted in April 2026, but no backend fires the hooks they rely on and the plugin runtime (Node over
JSON-RPC, 30 s action limit) is a poor fit for provider calls. Public copy already promises AI features.

The owner's constraints: existing installs must not change behaviour, admins get settings for anything
that makes sense, and every backend framework gets the feature.

## Decision

- **Two features, both off by default.** *AI assist* (in-app: suggest reply, summarize, rewrite) and an
  *MCP server* (an agent's own assistant reads and works tickets as that agent). Each has its own master
  switch in admin settings; while off, its routes answer 404 and nothing calls out.
- **Core, not plugins.** Both ship in each host package. The existing AI plugins are left untouched.
- **AI assist drafts, people send.** Output lands only in the reply composer or the ticket sidebar. The
  model gets no tools. Ticket text is treated as untrusted input.
- **Two provider drivers.** `openai_compatible` (OpenAI, OpenRouter, Gemini, Mistral, Groq, DeepSeek,
  xAI, Ollama, LM Studio, Azure, anything with the Chat Completions format) and native `anthropic`.
  Keys are encrypted at rest and never sent to the browser. No provider SDKs.
- **MCP over the staff API's tokens.** Stateless Streamable HTTP at `{api prefix}/mcp`, bearer token =
  an agent staff API token. Tools act as that agent and respect ticket visibility. Customer replies over
  MCP are off unless an admin allows them; internal notes are always allowed when MCP is on. Tokens made
  on the connect page are of kind `mcp` and work only on the MCP endpoint (and, in Laravel, to revoke
  themselves), so an assistant cannot use one to get around the MCP settings through the REST API.
- **Connecting is copy and paste.** A "Connect an AI assistant" page creates a token, shows it once, and
  offers a ready prompt for Claude Code (which runs `claude mcp add`), a Claude Desktop config
  (`mcp-remote`), and a generic `mcp.json` snippet. Web connectors that require OAuth (claude.ai,
  ChatGPT) are out of scope for this version.
- **"Agent" stays human.** Code, UI and docs say "AI assist" and "AI assistant", never "AI agent".

The specifics (setting keys, routes, payloads, tool names) are in
[domain-model/ai-assist-and-mcp.md](../domain-model/ai-assist-and-mcp.md).

## Consequences

- Every backend adds two additive tables (`escalated_ai_connections`, `escalated_ai_requests`), the
  settings keys, the agent and admin routes, and the MCP endpoint. Ports follow Laravel's tests.
- The shared frontend adds an admin settings page, composer and sidebar actions, and the connect page;
  their page names join the page contract.
- Staff API tokens carry a kind (`mcp`); backends that had no such field add it as an additive column.
- Usage logs store metadata only unless an admin opts in to storing content.
- A few per-backend differences are accepted (no MCP token self-revoke where there is no revoke route,
  an MCP rate limit of its own where there is no staff API limit, wp-admin screens on WordPress); they
  are listed in the domain-model doc.

## Alternatives considered

- **Finish the AI plugins.** Rejected: no backend fires the hooks, the runtime's limits don't suit
  provider calls, and keys would sit in plain plugin config.
- **AI workers that read customer code (2026-09 research).** Kept for later. It needs a shared context
  service and a fuller security design; drafting replies and MCP deliver value without it.
- **One provider SDK per vendor.** Rejected: OpenAI-compatible endpoints cover most vendors with one
  driver, and SDKs would add dependencies to every port.
- **MCP with OAuth.** Deferred: it would let web connectors (claude.ai, ChatGPT) connect, but needs an
  authorization server in every backend. Bearer tokens cover Claude Code, Claude Desktop, Cursor and
  VS Code today.
