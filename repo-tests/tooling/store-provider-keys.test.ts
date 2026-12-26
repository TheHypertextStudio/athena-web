import { createHmac, generateKeyPairSync } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { decodeAppPrivateKey } from '../../packages/integrations/src/github-app';
import { RealGitHubObserver } from '../../packages/integrations/src/observer-github';
import {
  type GitHubAppDetails,
  githubSecrets,
  googleSecrets,
  missingGitHubAccess,
  readGitHubApp,
  secretsRequest,
  setGitHubWebhook,
} from '../../scripts/store-provider-keys';

const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs1',
  format: 'pem',
});
const key = { appId: '42', privateKeyPem };
const app: GitHubAppDetails = {
  id: 42,
  slug: 'docket-test',
  client_id: 'Iv23test',
  permissions: { issues: 'read', pull_requests: 'read', contents: 'read' },
  events: ['issues', 'issue_comment', 'pull_request', 'pull_request_review_comment', 'push'],
};
const callback = 'https://app.example.test/api/auth/callback/google';

function googleFile(redirects: readonly string[]): string {
  return JSON.stringify({
    web: { client_id: 'google-id', client_secret: 'google-secret', redirect_uris: redirects },
  });
}

describe('Google client file', () => {
  it('reads the client id and secret', () => {
    expect(googleSecrets(googleFile([callback]), [callback])).toEqual({
      GOOGLE_CLIENT_ID: 'google-id',
      GOOGLE_CLIENT_SECRET: 'google-secret',
    });
  });

  it('refuses a client that would send people to an address Google rejects', () => {
    expect(() => googleSecrets(googleFile([]), [callback])).toThrow(callback);
  });

  it('refuses a desktop client', () => {
    expect(() => googleSecrets('{"installed":{}}', [])).toThrow('Web application');
  });
});

describe('GitHub App key', () => {
  it('identifies itself as the app and reads its details', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(app));
    await expect(readGitHubApp(key, fetcher)).resolves.toEqual(app);

    const headers = new Headers(fetcher.mock.calls[0]?.[1]?.headers);
    const claims = headers.get('authorization')?.split('.')[1] ?? '';
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString('utf8'))).toMatchObject({
      iss: '42',
    });
  });

  it('stops when GitHub rejects the key', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 401 }));
    await expect(readGitHubApp(key, fetcher)).rejects.toThrow('401');
  });

  it('stores values the API can use: a readable key and a secret that checks a signature', () => {
    const values = githubSecrets(key, app, 'signing-secret');
    expect(decodeAppPrivateKey(values['GITHUB_APP_PRIVATE_KEY'] ?? '')).toBe(privateKeyPem);

    const rawBody = '{"action":"opened"}';
    const signature = createHmac('sha256', 'signing-secret').update(rawBody).digest('hex');
    const observer = new RealGitHubObserver({
      signingSecret: values['GITHUB_APP_WEBHOOK_SECRET'] ?? '',
    });
    expect(
      observer.verifySignature({
        rawBody,
        headers: { 'x-hub-signature-256': `sha256=${signature}` },
      }),
    ).toBe(true);
  });

  it('sends updates to the address outside the signed-in API', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({}));
    await setGitHubWebhook(key, 'https://api.example.test', 'signing-secret', fetcher);

    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(url).toBe('https://api.github.com/app/hook/config');
    expect(init?.method).toBe('PATCH');
    expect(JSON.parse(init?.body as string)).toEqual({
      url: 'https://api.example.test/internal/ingest/github',
      content_type: 'json',
      insecure_ssl: '0',
      secret: 'signing-secret',
    });
  });

  it('names the access the app still lacks', () => {
    expect(missingGitHubAccess(app)).toEqual([]);
    expect(missingGitHubAccess({ ...app, permissions: {}, events: ['issues'] })).toContain(
      'permission contents',
    );
  });
});

it('stores all secrets in one new version', () => {
  expect(JSON.parse(secretsRequest({ A: '1', B: '2' }))).toEqual({
    secrets: {
      A: { name: 'A', text: '1', type: 'secret_text' },
      B: { name: 'B', text: '2', type: 'secret_text' },
    },
  });
});
