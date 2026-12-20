import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseAppearance,
  readAppearance,
  resolveAppearance,
  saveAppearance,
} from '../src/appearance.ts';
import { assertPublicUrls, webUrl } from '../src/config.ts';

await test('system appearance follows the OS, explicit choices override it', () => {
  assert.equal(resolveAppearance('system', true), 'dark');
  assert.equal(resolveAppearance('system', false), 'light');
  assert.equal(resolveAppearance('light', true), 'light');
  assert.equal(resolveAppearance('dark', false), 'dark');
});

await test('invalid preferences and unavailable storage preserve a usable system default', () => {
  assert.equal(parseAppearance('<script>'), 'system');
  assert.equal(
    readAppearance(() => {
      throw new Error('Blocked');
    }),
    'system',
  );
  assert.equal(
    saveAppearance(() => {
      throw new Error('Blocked');
    }, 'dark'),
    false,
  );
});

await test('destinations reject executable URLs, credentials and public loopback builds', () => {
  assert.throws(() => webUrl('javascript:alert(1)'));
  assert.throws(() => webUrl('https://user:password@example.com/'));
  assert.throws(() => {
    assertPublicUrls(['http://localhost:4173/']);
  });
  assert.throws(() => {
    assertPublicUrls(['https://docket.localhost/']);
  });
  assert.doesNotThrow(() => {
    assertPublicUrls(['https://example.com/']);
  });
});
