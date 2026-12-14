import { randomUUID } from 'node:crypto';
import { beforeAll, expect, it } from 'vitest';
import { api } from '../../src/client';
import { env } from '../../src/env';
import { webhookHeaders } from '../../src/webhook';

// Use an isolated, synchronous fixture with agent replies off and an agent
// who can see all new tickets. No SMTP connection or provider account is used.
const postmarkPath = process.env.ESCALATED_CONFORMANCE_POSTMARK_PATH;
const token = process.env.ESCALATED_CONFORMANCE_POSTMARK_TOKEN;
const inbox = 'support@example.test';
const reserved = 'reply+42.a7.0123456789abcdef@example.test';

beforeAll(() => {
  if (!postmarkPath || !token) throw new Error('Set the Postmark fixture path and token.');
  const base = new URL(env().baseUrl);
  if (new URL(postmarkPath, base).origin !== base.origin) {
    throw new Error('The test webhook must be on the same origin as the staff API.');
  }
});

async function totalTickets(): Promise<number> {
  const response = await api('GET', '/tickets', { query: { per_page: 1 } });
  expect(response.status).toBe(200);
  expect(Number.isSafeInteger(response.json.meta.total)).toBe(true);
  return response.json.meta.total;
}

function email(to: string) {
  const id = randomUUID();
  return {
    MessageID: id,
    From: 'customer@conformance.test',
    FromFull: { Email: 'customer@conformance.test', Name: '' },
    To: to,
    ToFull: [{ Email: to, Name: '' }],
    Subject: 'Inbound delivery ' + id,
    TextBody: 'Please check this delivery.',
    Headers: [{ Name: 'Message-ID', Value: '<' + id + '@example.test>' }],
    Attachments: [],
  };
}

async function deliver(payload: ReturnType<typeof email>) {
  const response = await fetch(new URL(postmarkPath!, env().baseUrl), {
    method: 'POST',
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      ...webhookHeaders(process.env.ESCALATED_CONFORMANCE_POSTMARK_AUTH ?? 'postmark', token!),
    },
    body: JSON.stringify(payload),
  });
  await response.arrayBuffer();
  expect(response.status).toBeGreaterThanOrEqual(200);
  expect(response.status).toBeLessThan(300);
}

it('creates one ticket for a bare sender and acknowledges a retry without duplicating it', async () => {
  const before = await totalTickets();
  const payload = email(inbox);
  await deliver(payload);
  expect(await totalTickets()).toBe(before + 1);
  await deliver(payload);
  expect(await totalTickets()).toBe(before + 1);
});

it.each(['recipient', 'To', 'Delivered-To', 'X-Original-To'])(
  'reserves a disabled staff address in %s on first delivery and retry',
  async (source) => {
    const before = await totalTickets();
    const payload = email(source === 'recipient' ? reserved : inbox);
    if (source !== 'recipient') payload.Headers.push({ Name: source, Value: reserved });
    await deliver(payload);
    expect(await totalTickets()).toBe(before);
    await deliver(payload);
    expect(await totalTickets()).toBe(before);
  },
);
