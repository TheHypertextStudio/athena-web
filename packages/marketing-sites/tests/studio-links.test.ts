import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkFirstStudioMention, STUDIO_URL } from '../src/studio-links.ts';

await test('links only the first mention of Hypertext Studio inside main', () => {
  const input =
    '<html><head><title>Hypertext Studio</title></head><body>' +
    '<header>Hypertext Studio</header>' +
    '<main><p>Operated by Hypertext Studio. Later, Hypertext Studio stays plain text.</p></main>' +
    '<footer>Hypertext Studio<hypertext-studio-credit></hypertext-studio-credit></footer>' +
    '</body></html>';
  const expected =
    '<html><head><title>Hypertext Studio</title></head><body>' +
    '<header>Hypertext Studio</header>' +
    `<main><p>Operated by <a href="${STUDIO_URL}">Hypertext Studio</a>. Later, Hypertext Studio stays plain text.</p></main>` +
    '<footer>Hypertext Studio<hypertext-studio-credit></hypertext-studio-credit></footer>' +
    '</body></html>';
  assert.equal(linkFirstStudioMention(input), expected);
});

await test('links the full Hypertext Studio, LLC legal entity name', () => {
  const input = '<main><p>Agreement with Hypertext Studio, LLC and Hypertext Studio.</p></main>';
  const expected = `<main><p>Agreement with <a href="${STUDIO_URL}">Hypertext Studio, LLC</a> and Hypertext Studio.</p></main>`;
  assert.equal(linkFirstStudioMention(input), expected);
});

await test('is idempotent when main already links to hypertext.studio', () => {
  const input = `<main><p>By <a href="${STUDIO_URL}">Hypertext Studio</a> and Hypertext Studio.</p></main>`;
  assert.equal(linkFirstStudioMention(input), input);

  const trailingSlash = `<main><p>By <a href="${STUDIO_URL}/">Hypertext Studio</a> and Hypertext Studio.</p></main>`;
  assert.equal(linkFirstStudioMention(trailingSlash), trailingSlash);
});

await test('skips headings, interactive elements, code, comments, and emails', () => {
  const input =
    '<main>' +
    '<!-- Hypertext Studio -->' +
    '<h1>Hypertext Studio</h1>' +
    '<h2>Hypertext Studio</h2>' +
    '<button>Hypertext Studio</button>' +
    '<summary>Hypertext Studio</summary>' +
    '<code>Hypertext Studio</code>' +
    '<pre>Hypertext Studio</pre>' +
    '<a href="/about/">Hypertext Studio</a>' +
    '<p>Email legal@hypertext.studio for questions. Operated by Hypertext Studio.</p>' +
    '</main>';
  const expected =
    '<main>' +
    '<!-- Hypertext Studio -->' +
    '<h1>Hypertext Studio</h1>' +
    '<h2>Hypertext Studio</h2>' +
    '<button>Hypertext Studio</button>' +
    '<summary>Hypertext Studio</summary>' +
    '<code>Hypertext Studio</code>' +
    '<pre>Hypertext Studio</pre>' +
    '<a href="/about/">Hypertext Studio</a>' +
    `<p>Email legal@hypertext.studio for questions. Operated by <a href="${STUDIO_URL}">Hypertext Studio</a>.</p>` +
    '</main>';
  assert.equal(linkFirstStudioMention(input), expected);
});

await test('leaves documents without a main element unchanged', () => {
  const input = '<div><p>Hypertext Studio</p></div>';
  assert.equal(linkFirstStudioMention(input), input);
});
