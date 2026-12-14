# 2026-12-10: Agents can answer a ticket by replying to its email

## Status

Accepted. Laravel (`escalated-laravel` #345) is the port-of-record, and all eleven backends have a port
open; see [Implementation status](../domain-model/ai-assist-and-mcp.md#implementation-status).
Laravel's `docs/agent-email-replies.md` has the full detail.

## Context

Escalated emails agents about new tickets and replies. When an agent replies to that email from their
own inbox, every backend matches the ticket but only accepts the message from the requester, so the
agent's reply opens a new ticket with the agent as the "customer" and the real customer gets nothing.

The signed Reply-To (`reply+{ticketId}.{hmac8}@domain`) identifies the ticket, not the recipient, and
`From` can be forged, so the existing address cannot prove an agent sent the reply.

Four backends (NestJS, AdonisJS, Symfony, Spring) did not email agents about tickets at all, so they
needed ticket notification mail first.

## Decision

- **Recipient-bound address for staff.** While the feature is on, every ticket notification sent to a
  staff member who is not the ticket's requester carries `reply+{ticketId}.a{userId}.{mac}@{domain}`,
  where `mac` is the first 16 hex characters of HMAC-SHA256 over `{ticketId}|{userId}|agent`, keyed by
  the inbound secret. The MAC is lower-cased and compared in constant time; the user id is written as it
  is and must match `[A-Za-z0-9-]{1,64}` (anyone else keeps the ticket's address). Customers, and staff
  who are the requester, keep the ticket's address. Without an inbound secret no agent address is issued.
- **Identity comes from the signed address.** `From` and sender authentication only confirm it. The
  address is looked for in the provider's recipient field, `To`, `Delivered-To` and `X-Original-To`.
  A message sent to an agent-shaped address never opens a ticket. After the existing out-of-office check
  the checks run in this order:

  | Check | Rejection reason | Notice to the agent |
  |---|---|---|
  | The address MAC verifies | `invalid_address` | no |
  | The user it names exists | `unknown_user` | no |
  | The ticket it names exists | `ticket_not_found` | yes |
  | `From` equals the user's stored email (case-insensitive) | `sender_mismatch` | yes |
  | The user passes the agent or admin gate and may reply to the ticket | `no_access` | yes |
  | The `From` domain is in `allowed_domains`, when the list is set | `domain_not_allowed` | yes |
  | Sender authentication passes, when `require_authentication` is on | `not_authenticated` or `authentication_not_configured` | yes |
  | Text is left after the quoted history is cut | `empty_body` | yes |

- **Sender authentication fails closed.** The rule is DMARC pass for the `From` domain, or SPF and DKIM
  both pass for domains aligned with it (the domain itself or a subdomain). Which results count:
  - SES receipt verdicts always count; they arrive in the signed SNS notification. A notification with
    no verdict at all is rejected as `authentication_not_configured`.
  - An `Authentication-Results` header (Postmark, Mailgun, IMAP) counts only when the authserv-id of the
    first such header is in `trusted_authserv_ids`, an admin-editable list ("Trusted mail servers").
    With the list empty no header counts, and while `require_authentication` is on the reply is rejected
    as `authentication_not_configured`. Never fall back to trusting the first header: a provider that
    adds no header of its own passes on whatever the sender wrote, including `dmarc=pass`.
  - Postmark and Mailgun do not document an `Authentication-Results` header of their own, so they need a
    receiving mail server the admin runs in front of them, listed in `trusted_authserv_ids`. Otherwise
    take agent replies through SES or IMAP.
- **Rejections tell the agent.** The rejection is logged and the reason kept with the inbound record.
  The notice goes to the address stored on the user's account, never the `From` address, at most three
  per person per hour, only while `notify_on_rejection` is on. It is marked `Auto-Submitted:
  auto-generated` and has no signed Reply-To, so answering it posts nothing.
- **Accepted replies go through the normal reply service**, so the reply event fires and the requester
  is emailed as for a reply typed in the app.
- **Quoted history is cut** at a marker line (`##- Reply above this line -##`, translated) added to
  notifications while the feature is on, with fallbacks for `-----Original Message-----`, `On ...
  wrote:` and Outlook's `From:` / `Sent:` block, in English, German, French, Spanish, Dutch and Italian,
  and the HTML quote containers of Gmail, Apple Mail and Outlook. Agent replies are always cut. Requester
  replies are cut only when `strip_quoted_requester_replies` is on; new tickets are never cut.
- **`#note` makes an internal note.** If the first non-empty line is `#note` (any case), it is removed
  and the rest is saved as an internal note. A note notifies no customer and never reopens the ticket.
- **Internal notes are never emailed to anyone.** Laravel sends ticket mail only for public replies
  (`SendReplyNotifications` listens to `ReplyCreated`; a note raises `InternalNoteAdded`). The one
  exception is an @-mention in a note, which may notify the mentioned person, and only when that person
  is staff who can see the ticket.
- **Reopening is configurable** per kind of reply: `always`, `resolved_only` (reopen resolved, leave
  closed alone) or `never`.
- **Off by default.** With the feature off, every notification keeps today's Reply-To byte for byte.

### Settings

Stored in each backend's settings store, editable on the admin Settings page, with config as the
fallback. The backend lists the keys in the page's `supported_settings` prop and can send an
`agent_replies_notice` (for example when no inbound secret is set), so the shared page (`escalated` #282)
works unchanged.

| Setting key | Default |
|---|---|
| `agent_replies_enabled` | `false` |
| `agent_replies_require_authentication` | `true` |
| `agent_replies_allowed_domains` | `[]` (any domain) |
| `agent_replies_notify_on_rejection` | `true` |
| `agent_replies_trusted_authserv_ids` | `[]` (no header trusted) |
| `reopen_on_requester_reply` | `always` (today's behaviour) |
| `reopen_on_agent_reply` | `never` |
| `strip_quoted_requester_replies` | `false` |

### Ticket notification mail where it was missing

NestJS (#249), AdonisJS (#252), Symfony (#162) and Spring (#202) first gained ticket notification mail,
following Laravel's recipient rules:

- new ticket: the requester, and the assignee if the ticket starts assigned;
- public reply by the customer: the assignee and followers;
- public reply by staff: the requester (the guest email on a guest ticket);
- assignment: the new assignee; status change or resolution: the requester;
- internal notes: nobody; and nobody is mailed about their own action.

Each recipient gets their own message with the usual threading headers and the signed Reply-To. Every
new kind of mail is behind two admin switches, `notify_agents_by_email` and `notify_requesters_by_email`,
both default `false`, so upgraded installs do not start emailing people. Mail a backend already sent stays
as it was and is not gated. The switches show on `Escalated/Admin/Settings/EmailSettings` when the backend
sends the `notifyAgentsByEmail` / `notifyRequestersByEmail` props (`escalated` #283).

### Allowed differences between backends

- Go, Phoenix, Symfony and Spring log rejections and return the reason in the webhook response.
  These ports now keep a delivery receipt to recognize repeated messages across processes.
  .NET stores a delivery key on the original inbound row and retains the retry history.
  A repeated delivery must never create another ticket or reply.
- A reopen default may keep the backend's earlier behaviour to stay backwards compatible. NestJS has
  never reopened a ticket on an emailed requester reply, so `reopen_on_requester_reply` defaults to
  `never` there.
- WordPress uses wp-admin screens instead of the shared Vue frontend.

## Consequences

- Inbound adapters expose sender-authentication results.
- [email-threading](../domain-model/email-threading.md) gains the agent address format; the
  "never as staff" rule now has one exception, the verified agent address.
- With UUID user ids the local part is about 70 characters, over the 64 RFC 5321 allows. Admins should
  send a test reply through their provider and mail clients before relying on it.

## Alternatives considered

- **Trust `From` for known agent addresses.** Rejected: `From` is trivially forged.
- **Reuse the ticket-bound HMAC.** Rejected: every recipient of a ticket's mail shares it, so it cannot
  say which agent replied.
- **Trust the first `Authentication-Results` header.** Rejected: when the receiving provider adds none,
  the first header is one the sender wrote.
