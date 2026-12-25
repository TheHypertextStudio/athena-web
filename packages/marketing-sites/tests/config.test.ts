import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertPublicUrls, webUrl } from '../src/config.ts';

await test('destinations reject executable URLs, credentials, workers.dev, and public loopback builds', () => {
  assert.throws(() => webUrl('javascript:alert(1)'));
  assert.throws(() => webUrl('https://user:password@example.com/'));
  assert.throws(() => {
    assertPublicUrls(['http://localhost:4173/']);
  });
  assert.throws(() => {
    assertPublicUrls(['https://docket.localhost/']);
  });
  assert.throws(() => {
    assertPublicUrls(['https://docket-site.hypertext-studio.workers.dev/']);
  });
  assert.throws(() => {
    assertPublicUrls(['https://athena-site-preview.hypertext-studio.workers.dev/']);
  });
  assert.doesNotThrow(() => {
    assertPublicUrls(['https://example.com/']);
  });
});
