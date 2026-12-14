export function webhookHeaders(mode: string, token: string): Record<string, string> {
  switch (mode) {
    case 'postmark':
      return { 'X-Postmark-Token': token };
    case 'postmark-inbound':
      return { 'X-Postmark-Inbound-Token': token };
    case 'inbound-secret':
      return { 'X-Escalated-Inbound-Secret': token };
    case 'basic':
      return { Authorization: 'Basic ' + Buffer.from('postmark:' + token).toString('base64') };
    default:
      throw new Error('Unknown webhook authentication mode.');
  }
}
