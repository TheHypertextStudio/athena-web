import { PublicationOut } from '@docket/work/publish-contract';
import { describe, expect, it } from 'vitest';

import {
  includedResourceKeysEqual,
  publicationDialogState,
  publicationDialogDescription,
  resolvedPublicationDialogState,
  toggleIncludedResource,
} from '@/components/publishing/publish-action';
import { publicationStateStatus } from '@/components/publishing/use-publishing';

const publication = PublicationOut.parse({
  id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
  organizationId: '01ARZ3NDEKTSV4RRFFQ69G5FAW',
  subjectKind: 'program',
  subjectId: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
  slug: 'service-operations',
  published: true,
  publishedAt: '2026-08-23T12:00:00.000Z',
  sharesMedia: true,
  unpublishedAt: null,
  path: '/service-operations',
  urls: [],
});

describe('publicationDialogState', () => {
  it('does not expose a publish action while an initially empty publication cache resolves', () => {
    expect(publicationDialogState(null, 'loading')).toBe('loading');
    expect(publicationDialogState(publication, 'ready')).toBe('published');
    expect(publicationDialogState(null, 'error')).toBe('error');
  });

  it('holds cached publication data until the current dialog opening initializes its slug', () => {
    expect(publicationStateStatus(true, false, true, false)).toBe('loading');
    expect(resolvedPublicationDialogState('published', 2, 1)).toBe('loading');
    expect(resolvedPublicationDialogState('published', 2, 2)).toBe('published');
    expect(resolvedPublicationDialogState('error', 2, 1)).toBe('error');
  });

  it('states that inline figures and their attribution become public', () => {
    expect(publicationDialogDescription('unpublished', 'project')).toContain(
      'Inline images, video, audio, captions, credits, and license details become public',
    );
    expect(publicationDialogDescription('published', 'project')).toContain(
      'Inline images, video, audio, captions, credits, and license details are public',
    );
  });

  it('says how to share the video and audio of a page published before they were public', () => {
    const text = publicationDialogDescription('published', 'project', false);
    expect(text).toContain('Inline images, captions, credits, and license details are public');
    expect(text).toContain('unpublish the page and publish it again');
  });

  it('tracks included resources opt-in toggles regardless of selection order', () => {
    const fileA = { kind: 'attachment' as const, id: 'att-a' };
    const fileB = { kind: 'attachment' as const, id: 'att-b' };
    const selected = toggleIncludedResource(toggleIncludedResource([], fileA, true), fileB, true);
    expect(includedResourceKeysEqual(selected, [fileB, fileA])).toBe(true);
    expect(includedResourceKeysEqual(toggleIncludedResource(selected, fileA, false), [fileB])).toBe(
      true,
    );
  });
});
