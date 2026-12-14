import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { api, env } from '../../src';

const prefix = process.env.ESCALATED_CONFORMANCE_WEB_PREFIX ?? '/support';
const session = process.env.ESCALATED_CONFORMANCE_WEB_SESSION;
const version = process.env.ESCALATED_CONFORMANCE_INERTIA_VERSION;
const manifest = process.env.ESCALATED_CONFORMANCE_PAGES;
let pages: Record<string, { props: string[]; required: string[] }>;
let connect: URL;
let suffix: string;

function sameOrigin(path: string) {
  const origin = new URL(env().baseUrl).origin;
  const url = new URL(path, origin);
  if (url.origin !== origin) throw new Error('Expected a same-origin page URL');
  return url;
}

beforeAll(async () => {
  if (!session || !manifest) throw new Error('Provide an admin session cookie and the published frontend manifest.');
  pages = JSON.parse(readFileSync(manifest, 'utf8')).props;
  const { json } = await api('GET', '/meta', { token: null });
  expect(json.features).toContain('auth.exchange');
  expect(json.connect_url).toBeTruthy();
  connect = sameOrigin(json.connect_url);
  suffix = json.backend === 'django' ? '/' : '';
});

async function page(path: string, name: string) {
  const response = await fetch(sameOrigin(path), {
    headers: {
      Accept: 'text/html, application/xhtml+xml',
      'X-Inertia': 'true',
      ...(version ? { 'X-Inertia-Version': version } : {}),
      Cookie: session!,
    },
    redirect: 'manual',
  });
  expect(response.status, name).toBe(200);
  const body = await response.json() as { component: string; props: Record<string, any> };
  expect(body.component).toBe(name);
  expect(pages[name], 'component in the published manifest').toBeDefined();
  for (const prop of pages[name].required) {
    expect(body.props[prop], name + ' requires ' + prop).not.toBeNull();
    expect(body.props[prop], name + ' requires ' + prop).toBeDefined();
  }
  return { props: body.props, headers: response.headers };
}

it('shows AI settings with assist off and the provider choices available', async () => {
  const { props } = await page(prefix + '/admin/settings/ai' + suffix, 'Escalated/Admin/Settings/AiAssist');
  expect(props.settings.ai_enabled).toBe(false);
  expect(Array.isArray(props.connections)).toBe(true);
  expect(props.drivers).toEqual(expect.arrayContaining(['openai_compatible', 'anthropic']));
});

it('shows the configured MCP permissions in admin settings', async () => {
  const { props } = await page(prefix + '/admin/settings/mcp' + suffix, 'Escalated/Admin/Settings/Mcp');
  expect(props.settings.mcp_enabled).toBe(true);
  expect(props.settings.mcp_allow_customer_replies).toBe(false);
  sameOrigin(props.update_url);
});

it('gives the shared assistant page a usable endpoint and token controls', async () => {
  const { props } = await page(prefix + '/agent/ai-assistants' + suffix, 'Escalated/Agent/ConnectAiAssistant');
  expect(Array.isArray(props.tokens)).toBe(true);
  expect(sameOrigin(props.mcp_url).pathname).toMatch(/\/mcp\/?$/);
  sameOrigin(props.create_url);
  expect(props.revoke_url_template).toContain('__ID__');
});

it('renders consent at the advertised URL with a verified ID and no automatic approval', async () => {
  const id = 'a'.repeat(32);
  const target = new URL(connect);
  target.searchParams.set('redirect_uri', 'https://' + id + '.chromiumapp.org/');
  target.searchParams.set('code_challenge', 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  target.searchParams.set('code_challenge_method', 'S256');
  target.searchParams.set('state', 'check');
  target.searchParams.set('client_name', 'Conformance');
  const { props, headers } = await page(target.href, 'Escalated/Agent/ConnectExtension');
  expect(headers.get('x-frame-options')?.toUpperCase()).toBe('DENY');
  expect(headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  expect(props.extension_id).toBe(id);
  expect(props.params.state).toBe('check');
  expect(sameOrigin(props.approve_url).href).not.toBe(sameOrigin(props.deny_url).href);
});

it('shows the extension management page without exposing bearer credentials', async () => {
  const { props } = await page(prefix + '/agent/browser-extensions', 'Escalated/Agent/BrowserExtensions');
  expect(props.revoke_url_template).toContain('__ID__');
  expect(Array.isArray(props.tokens)).toBe(true);
  for (const row of props.tokens) expect(row).not.toHaveProperty('token');
});
