import { describe, expect, it } from 'vitest';

import {
  documentMediaIdFromSource,
  documentMediaPlainText,
  mediaKindForMimeType,
  parseDocumentMediaHtml,
  serializeDocumentMedia,
} from '../src/document-media';

describe('document media codec', () => {
  it('round-trips video, audio, and file blocks with captions', () => {
    const cases = [
      {
        version: 1 as const,
        kind: 'video' as const,
        src: '/v1/orgs/org1/document-media/m1',
        fileName: 'launch-demo.mp4',
        mimeType: 'video/mp4',
        byteSize: 2_048_000,
        caption: 'Release walkthrough',
      },
      {
        version: 1 as const,
        kind: 'audio' as const,
        src: '/v1/orgs/org1/document-media/m2',
        fileName: 'standup.wav',
        mimeType: 'audio/wav',
        byteSize: 512_000,
      },
      {
        version: 1 as const,
        kind: 'file' as const,
        src: '/v1/orgs/org1/document-media/m3',
        fileName: 'architecture & notes.pdf',
        mimeType: 'application/pdf',
        byteSize: 98_304,
      },
    ];
    for (const item of cases) {
      const serialized = serializeDocumentMedia(item);
      expect(parseDocumentMediaHtml(serialized)).toEqual(item);
    }
  });

  it('produces plain text with zero raw HTML tags', () => {
    const text = documentMediaPlainText({
      version: 1,
      kind: 'file',
      src: '/v1/orgs/org1/document-media/m3',
      fileName: 'spec.pdf',
      mimeType: 'application/pdf',
      byteSize: 1024,
      caption: 'Final draft',
    });
    expect(text).toBe('spec.pdf — Final draft');
    expect(text).not.toContain('<');
  });

  it('rejects external or protocol-relative URLs and arbitrary HTML', () => {
    expect(() =>
      serializeDocumentMedia({
        version: 1,
        kind: 'file',
        src: 'https://evil.example/file.mp4',
        fileName: 'file.mp4',
        mimeType: 'video/mp4',
        byteSize: 1,
      }),
    ).toThrow();
    expect(parseDocumentMediaHtml('<video src="https://evil.example/a.mp4"></video>')).toBeNull();
    expect(documentMediaIdFromSource('/v1/orgs/org1/document-media/abc123?x=1')).toBe('abc123');
    expect(mediaKindForMimeType('video/mp4')).toBe('video');
    expect(mediaKindForMimeType('audio/wav')).toBe('audio');
    expect(mediaKindForMimeType('application/pdf')).toBe('file');
  });
});
