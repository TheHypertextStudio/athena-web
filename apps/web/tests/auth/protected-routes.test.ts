/** Every authenticated page is behind the entry gate, including the ones reached from an email. */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';

import { config, isProtectedPath, proxy } from '../../src/proxy';

/** The top-level folders of the `(app)` route group, read from disk. */
const APP_SEGMENTS = readdirSync(join(import.meta.dirname, '../../src/app/(app)'), {
  withFileTypes: true,
})
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

describe('protected routes', () => {
  it('covers every folder in the (app) route group', () => {
    // Invitations shipped without this: the link was lost at sign-in, and the invitation page
    // stayed on screen after someone joined.
    expect(APP_SEGMENTS).toContain('invitations');
    for (const segment of APP_SEGMENTS) {
      expect(isProtectedPath(`/${segment}`), segment).toBe(true);
      expect(config.matcher).toContain(`/${segment}`);
      expect(config.matcher).toContain(`/${segment}/:path*`);
    }
  });

  it('brings a signed-out invitee back to their invitation', () => {
    const response = proxy(new NextRequest('https://docket.localhost/invitations/tok-abc'));

    expect(response.headers.get('location')).toBe(
      'https://docket.localhost/sign-in?callbackURL=%2Finvitations%2Ftok-abc',
    );
  });
});
