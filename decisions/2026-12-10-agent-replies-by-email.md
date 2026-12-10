# 2026-12-10: Agents can answer a ticket by replying to its email

## Status

Accepted. Laravel is the port-of-record; other backends follow.

## Context

Escalated emails agents about new tickets and replies. When an agent replies to that email from their
own inbox, every backend today matches the ticket but only accepts the message from the requester, so
the agent's reply opens a new ticket with the agent as the "customer" and the real customer gets nothing.

The signed Reply-To (`reply+{ticketId}.{hmac8}@domain`) identifies the ticket, not the recipient, and
`From` can be forged, so the existing address cannot prove an agent sent the reply.

## Decision

- **Recipient-bound address for agents.** Notifications to an agent carry
  `reply+{ticketId}.a{userId}.{mac}@{domain}`, where `mac` is HMAC-SHA256 over `ticketId|userId|agent`,
  at least 16 hex characters, compared timing-safely. The requester format is unchanged.
- **Identity comes from the signed address.** A reply posts as the agent only if the address verifies,
  `From` equals that user's stored email, the user still passes the agent gate and can see the ticket,
  and (by default) the message passed sender authentication: DMARC pass, or SPF and DKIM pass aligned
  with the From domain. An optional allow-list limits the From domains.
- **Fail closed.** Any failed check means no ticket and no reply; the inbound record is marked rejected
  with a reason, and the agent gets a short rate-limited notice at their stored address. Tampered or
  unknown agent addresses are rejected without a notice.
- **Quoted history is stripped** at a marker line added to notifications, with fallbacks for Outlook,
  Gmail, Apple Mail and `-----Original Message-----`.
- **`#note` on the first line** saves the reply as an internal note.
- **Reopening is configurable** per kind of reply (`always`, `resolved_only`, `never`); requester replies
  default to `always` (today) and agent replies to `never`.
- **Off by default** (`inbound_email.agent_replies.enabled`), editable in admin settings with config as
  fallback. With it off, every notification keeps today's Reply-To byte for byte.

## Consequences

- Inbound adapters expose sender-authentication results (SES verdicts; the receiving MTA's first
  `Authentication-Results` header for IMAP, Postmark and Mailgun).
- [email-threading](../domain-model/email-threading.md) gains the agent address format; the
  "never as staff" rule now has one exception, the verified agent address.

## Alternatives considered

- **Trust `From` for known agent addresses.** Rejected: `From` is trivially forged.
- **Reuse the ticket-bound HMAC.** Rejected: every recipient of a ticket's mail shares it, so it cannot
  say which agent replied.
