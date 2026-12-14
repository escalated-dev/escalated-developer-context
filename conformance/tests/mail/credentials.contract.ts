import { expect, it } from 'vitest';
import { webhookHeaders } from '../../src/webhook';

it.each([
  ['postmark', 'X-Postmark-Token', 'fixture'],
  ['postmark-inbound', 'X-Postmark-Inbound-Token', 'fixture'],
  ['inbound-secret', 'X-Escalated-Inbound-Secret', 'fixture'],
  ['basic', 'Authorization', 'Basic ' + Buffer.from('postmark:fixture').toString('base64')],
])('uses only the %s webhook credential', (mode, header, value) => {
  expect(webhookHeaders(mode, 'fixture')).toEqual({ [header]: value });
});

it('fails closed for an unknown authentication mode', () => {
  expect(() => webhookHeaders('other', 'fixture')).toThrow(/webhook authentication/);
});
