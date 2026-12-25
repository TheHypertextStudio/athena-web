import { afterEach, describe, expect, it, vi } from 'vitest';

import { GET } from '../../src/app/(auth)/oauth/callback/native/android/route';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('native Android OAuth callback fallback route', () => {
  it('returns an uncacheable, non-referring, unframeable fallback page without scripts', async () => {
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(response.headers.get('x-frame-options')).toBe('DENY');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');

    const body = await response.text();
    expect(body).toContain('Return to your app');
    expect(body).toContain('on your device');
    expect(body).not.toMatch(/<script\b/i);
    expect(body).not.toContain('code=');
    expect(body).not.toContain('state=');
  });

  it('overrides Next global referrer policy for native OAuth callback routes', async () => {
    vi.stubEnv('API_URL', 'https://api.clearthedocket.com');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://clearthedocket.com');
    const { default: nextConfig } = await import('../../next.config');
    const headerRules = (await nextConfig.headers?.()) ?? [];
    const callbackIndex = headerRules.findIndex(
      (rule) => rule.source === '/oauth/callback/native/:platform',
    );
    const callbackRule = headerRules[callbackIndex];
    expect(callbackRule?.headers).toContainEqual({ key: 'Cache-Control', value: 'no-store' });
    expect(callbackRule?.headers).toContainEqual({ key: 'Referrer-Policy', value: 'no-referrer' });
    expect(callbackIndex).toBeGreaterThan(
      headerRules.findIndex((rule) => rule.source === '/:path*'),
    );
  });
});
