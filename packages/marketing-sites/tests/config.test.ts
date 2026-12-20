import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertPublicUrls, webUrl } from '../src/config.ts';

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
