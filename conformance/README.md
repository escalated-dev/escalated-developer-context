# Staff API conformance suite

A black-box test suite for the staff REST API defined in `contracts/staff-api-v1.md`. Each backend runs it in CI against a live install. The suite knows nothing about the backend's language or framework; it only speaks HTTP.

## Run it

Node 22 or newer.

```bash
cd conformance
npm ci
ESCALATED_CONFORMANCE_URL=http://localhost:8000/support/api/v1 \
ESCALATED_CONFORMANCE_TOKEN=<agent token> \
ESCALATED_CONFORMANCE_ADMIN_TOKEN=<admin token> \
npm test
```

| Variable | Required | Meaning |
|---|---|---|
| `ESCALATED_CONFORMANCE_URL` | yes | Full API base, including the prefix and `/v1` |
| `ESCALATED_CONFORMANCE_TOKEN` | yes | Token with the `agent` ability |
| `ESCALATED_CONFORMANCE_ADMIN_TOKEN` | no | Token with the `admin` ability, for the report routes |
| `ESCALATED_CONFORMANCE_REVOCABLE_TOKEN` | no | A spare agent token. The `POST /auth/revoke` test spends it and checks it is 401 afterwards. Without it that test is skipped |
| `ESCALATED_CONFORMANCE_CONNECT_CODE` | no | A fresh connect code. See [Connect fixture](#connect-fixture) |
| `ESCALATED_CONFORMANCE_CONNECT_CODE_2` | no | A second fresh code for the same verifier and `redirect_uri`, spent by the failure cases |
| `ESCALATED_CONFORMANCE_CONNECT_VERIFIER` | no | The `code_verifier` both codes were issued for |
| `ESCALATED_CONFORMANCE_CONNECT_REDIRECT_URI` | no | The `redirect_uri` both codes were issued for |
| `ESCALATED_CONFORMANCE_FORBIDDEN_TRANSITION` | no | A status change this backend refuses, as `from:to`, for example `open:live`. The suite checks it answers 422 with `errors.status`. Unset on a backend that allows every change; that test is then skipped |

## Seed the install must have

Each backend's CI provides this before `npm test`:

- Two staff users: the token's owner and one other agent.
- At least three open tickets, at least one unassigned, and at least one open ticket assigned to someone. The action tests change that ticket and put its status, priority and assignee back; the API cannot unassign, so an assigned ticket is needed for the assign test. The replies and notes they add stay on the ticket.
- At least one department.
- Canned responses and macros are optional. The macro test runs only when a macro exists whose actions are all `priority` or `note`; otherwise it is skipped with the reason. It reads the ticket back to check the macro's priority and each internal note it adds, then puts the priority back. The macro 404 test uses an unknown id and needs no seed. Status actions are left out because the suite cannot know whether the backend lets it put the status back.

Run it against a throwaway seed. The suite sends `DELETE /tickets/{reference}` with an agent token and expects 403; a backend that gets that wrong would delete the ticket.

Request counts per run, for a backend that serves every feature:

| Bucket | Requests | Limit |
|---|---|---|
| Agent token | 52 to 55 (53 with every fixture set, plus 1 when the seeded ticket already has the macro's priority; more only when a restore step has to retry) | 60 per minute per token |
| Revocable token | 2 | 60 per minute per token |
| Token minted by the connect test | 2 | 60 per minute per token |
| `POST /auth/exchange`, per IP | 11 (1 + 4 + 6 until the 429), at most 16 | 10 per minute per IP |
| Other unauthenticated or invalid-token requests, per IP | 7 (5 with no token, 2 with a garbage token) | the install's per-IP limit |

The exchange limit is per IP, not per token, so its requests are counted on their own. The rate limit test in `70-connect` exists to use that bucket up, which is why it runs last. Wait a minute before running the suite again from the same IP, or the first exchange tests see 429.

### Connect fixture

The connect tests in `70-connect` need two codes that a staff member would get by clicking Approve on the connect page. A suite that only speaks HTTP cannot click, so each backend's CI seeds them before `npm test`:

- Pick one `code_verifier` (43 to 128 characters from `[A-Za-z0-9-._~]`) and one valid `redirect_uri`, for example `https://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.chromiumapp.org/`.
- Issue two codes for the token owner through the backend's own code-issuing path, with the challenge computed from that verifier and that `redirect_uri`. Pass them in as `ESCALATED_CONFORMANCE_CONNECT_CODE` and `ESCALATED_CONFORMANCE_CONNECT_CODE_2`.
- Give them a long TTL, for example an hour, so a slow CI job does not see them expire. Do this in CI only: production keeps the contract's 60-second TTL, and a command or route that issues codes without the connect page must not be reachable outside the test environment.

The tests check that the first code gives a token with abilities `["agent"]` and `Cache-Control: no-store`, that a second use of it is 400, and that the second code is 400 with a wrong verifier and then also 400 with the right one, because a failed exchange still consumes the code. Without the fixture these three tests are skipped with the reason. The rate limit test needs only `auth.exchange` in `GET /meta`.

`npm run typecheck` checks the TypeScript without calling anything.

## Inbound mail conformance

Run `npm run test:mail` against a disposable test install with synchronous
processing and outbound mail captured locally. This suite creates a ticket.
Use a fresh database with no concurrent writers. Leave agent replies off,
enable the Postmark adapter, and give the test agent visibility of every
new ticket. The sender is `customer@conformance.test`. The suite sends
fixtures directly to the local webhook and uses the staff API to count
tickets after each delivery. No provider account is needed.

Set `ESCALATED_CONFORMANCE_URL` as above. Set `ESCALATED_CONFORMANCE_TOKEN` to a second agent token, kept for this suite. Do not reuse the token `npm test` ran with: that run spends about 53 of the token's 60 requests per minute, so a mail run straight after it sees 429 responses. The backends' CI seeds a separate mail token, for example `MAIL_TOKEN` or `ESCALATED_CONFORMANCE_MAIL_TOKEN`, and passes it here.
Set `ESCALATED_CONFORMANCE_POSTMARK_PATH` to the webhook path on the same
origin (for example `/support/inbound/postmark`) and
`ESCALATED_CONFORMANCE_POSTMARK_TOKEN` to a temporary webhook token for
the install. Set `ESCALATED_CONFORMANCE_POSTMARK_AUTH` to the adapter's credential format.
The webhook receives one credential. The agent token is used only for the staff API.

| Mode | Webhook authentication |
|---|---|
| `postmark` (default) | X-Postmark-Token |
| `postmark-inbound` | X-Postmark-Inbound-Token |
| `inbound-secret` | X-Escalated-Inbound-Secret |
| `basic` | HTTP Basic, username postmark and the temporary token as password |

The first case requires one new ticket on the first ordinary delivery
and no additional ticket on retry. The remaining cases require a 2xx
response and no new ticket for a reserved agent address in the provider
recipient, `To`, `Delivered-To` or `X-Original-To`, including on retry.
Keep the native service tests for reply counts, rejection reasons and
notification delivery.

## MCP and staff permissions

Run `npm run test:mcp` with MCP enabled, ticket updates on, customer replies
off and a full agent in the test database. Set `ESCALATED_CONFORMANCE_MCP_TOKEN`
to a separate token of kind `mcp` issued to the agent. Its default endpoint
is `/mcp` under the API base. Override `ESCALATED_CONFORMANCE_MCP_PATH` if needed.

The tests require authentication, reject this token on staff REST, check
protocol negotiation and the tool schemas, compare a visible ticket across
REST and MCP, and check the opening message. They call the disabled reply
tool directly and expect an error. No external assistant or provider is involved.

## Shared frontend pages

Run `npm run test:ui` against the same disposable install with AI assist off.
Use a fresh admin account with agent access. Pass the following values.

| Variable | Meaning |
|---|---|
| `ESCALATED_CONFORMANCE_WEB_SESSION` | Cookie header from the test session, kept in memory and masked in CI |
| `ESCALATED_CONFORMANCE_WEB_PREFIX` | Web route prefix, default `/support` |
| `ESCALATED_CONFORMANCE_INERTIA_VERSION` | For hosts with versioned assets, send the same asset version as the signed-in browser. A mismatch results in HTTP 409. |
| `ESCALATED_CONFORMANCE_PAGES` | Absolute path to the frontend package's published `pages.json` or its checked-in copy |

The tests read the Inertia page responses, verify component names and required
props against the manifest and check the AI assist and MCP settings. They
open the advertised extension URL, check the consent buttons and framing
headers, and inspect both connection management pages. The client refuses
cross-origin URLs and does not follow redirects. WordPress uses native
wp-admin forms and needs its own browser checks. Keep the browser save and
reload tests and native permission tests alongside the HTTP checks.

## What a failure looks like

- URL unreachable: one failure in `00-meta` that names the URL, for example `Could not connect to http://127.0.0.1:9/meta: ...`.
- `GET /meta` answers 404: one failure, `Backend does not serve staff API contract v1 (GET /meta is 404)`. Every other file is skipped.
- `GET /meta` answers anything else that is not a 200 JSON object with a string `api_version`: one failure that says what came back, for example `GET /meta answered 302 (Location: http://127.0.0.1:8787/login); contract v1 says /meta is public and answers 200` or `GET /meta returned non-JSON (text/html): <!doctype html>...`. Every other file is skipped.

## Writing tests

Test files import only from `../src`:

```ts
import { api, env, describeContract } from '../src';

describeContract('GET /tickets', () => {
  it('requires a token', async () => {
    const res = await api('GET', '/tickets', { token: null });
    expect(res.status).toBe(401);
  });
});
```

`env()` returns `{ baseUrl, agentToken, adminToken? }` and throws a clear message when a variable is missing.

`api(method, path, { token?, query?, body?, retry? })` returns `{ status, headers, json, text }`.

- `token` defaults to the agent token. Pass `null` to send no Authorization header, or another string to use that token.
- `json` is `null` when the body is empty or not JSON.
- `text` is the raw body.
- A 429 is retried once after waiting `Retry-After` seconds. Pass `retry: false` to get the 429 itself.
- A connection failure throws an error that names the URL.

### Skipping when the contract is absent

`vitest.config.ts` registers `src/global-setup.ts` as a Vitest `globalSetup`. It calls `GET /meta` once per run and shares the result with every test file through `provide('contractState', ...)`. The state is `ok` (a 200 JSON object with a string `api_version`), `missing` (anything else, with a message naming what came back), `unreachable` or `misconfigured`.

- `tests/00-meta.test.ts` reads the state with `inject('contractState')` and reports the failure once, with the right message.
- Every other test file wraps its tests in `describeContract(name, fn)` instead of `describe`. When the state is not `ok`, the block is skipped, so a backend without the API gets one clear failure and not a wall of red.

Files run one at a time, in name order, because they share one live install. `vitest.config.ts` sets `fileParallelism: false` and an alphabetical sequencer (`src/sequencer.ts`), since Vitest's default sequencer does not promise an order. Name new files `NN-topic.test.ts`.

`expectSchema(name, value)` (from `../src`) validates a value against a component of `contracts/staff-api-v1.openapi.yaml` with Ajv and fails with the full error list. `hasFeature(name)` tells whether `GET /meta` lists a feature, for `it.skipIf(!hasFeature('x'))`; it makes no request. `connectFixture()` returns the connect fixture or the names of the variables that are missing. `forbiddenTransition()` reads `ESCALATED_CONFORMANCE_FORBIDDEN_TRANSITION`. The contract lets each backend choose which status changes it allows, so the status round-trip test tries `waiting_on_customer`, `in_progress`, `waiting_on_agent` and `open` in turn, treats a 422 with `errors.status` (`isRefusedTransition`) as "not allowed from here", and skips when every candidate is refused.

Assertions in a `finally` block use `expect.soft`, so a failure in the clean-up does not hide the first failure in the test.
