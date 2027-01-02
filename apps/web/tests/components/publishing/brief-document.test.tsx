import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { serializeDocumentFigure, serializeDocumentMedia } from '@docket/markdown-tree';
import type { PublicBriefOut } from '@docket/work/publish-contract';
import { WorkEntityId } from '@docket/work/ids';

import { BriefDocument } from '../../../src/components/publishing/brief-document';

function briefWithDescription(description: string): PublicBriefOut {
  return {
    subjectKind: 'project',
    subjectId: WorkEntityId.parse('01J00000000000000000000000'),
    slug: 'route-redesign',
    workspaceSlug: 'rtc',
    workspaceName: 'RTC',
    vocabulary: { preset: 'startup' },
    title: 'Route redesign',
    summary: null,
    description,
    facts: [],
    sections: [],
    publishedAt: '2026-09-05T00:00:00.000Z',
    sharesMedia: true,
    updatedAt: '2026-09-05T00:00:00.000Z',
    canonicalUrl: null,
    resources: [],
  };
}

describe('BriefDocument Markdown', () => {
  const figure = serializeDocumentFigure({
    version: 1,
    src: '/v1/orgs/org-1/images/image-1',
    alt: 'Route 109 bus',
    decorative: false,
    caption: 'The current Route 109 bus.',
    creditText: 'RTC',
  });

  it('renders full Markdown and rewrites a private image to the shared-host public route', () => {
    render(
      <BriefDocument
        brief={briefWithDescription(`# Service plan\n\n${figure}`)}
        imageRoute={{ kind: 'shared' }}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Service plan', level: 1 })).toBeVisible();
    expect(screen.getByRole('img', { name: 'Route 109 bus' })).toHaveAttribute(
      'src',
      '/v1/public/briefs/rtc/route-redesign/images/image-1',
    );
    expect(screen.getByText('The current Route 109 bus.')).toBeVisible();
  });

  it('plays a video from the public route and leaves a file card as its name', () => {
    const video = serializeDocumentMedia({
      version: 1,
      kind: 'video',
      src: '/v1/orgs/org-1/document-media/media-1',
      fileName: 'walkthrough.mp4',
      mimeType: 'video/mp4',
      byteSize: 4,
    });
    const file = serializeDocumentMedia({
      version: 1,
      kind: 'file',
      src: '/v1/orgs/org-1/document-media/media-2',
      fileName: 'budget.xlsx',
      mimeType: 'application/vnd.ms-excel',
      byteSize: 4,
    });
    const { container } = render(
      <BriefDocument
        brief={briefWithDescription(`${video}\n\n${file}`)}
        imageRoute={{ kind: 'shared' }}
      />,
    );

    expect(screen.getByLabelText('walkthrough.mp4')).toHaveAttribute(
      'src',
      '/v1/public/briefs/rtc/route-redesign/media/media-1',
    );
    // Docket's own controls, not the browser's.
    expect(screen.getByLabelText('walkthrough.mp4')).not.toHaveAttribute('controls');
    expect(screen.getByRole('button', { name: 'Play walkthrough.mp4' })).toBeVisible();
    // The same card as inside Docket, for watching only.
    expect(screen.getByRole('button', { name: 'View walkthrough.mp4 full size' })).toBeVisible();
    expect(
      screen.queryByRole('link', { name: 'Download walkthrough.mp4' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('budget.xlsx')).toBeVisible();
    expect(container.innerHTML).not.toContain('document-media/media-2');
  });

  it('shows the length of a video that loaded before the page became interactive', () => {
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(1);
    vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(42);
    const video = serializeDocumentMedia({
      version: 1,
      kind: 'video',
      src: '/v1/orgs/org-1/document-media/media-1',
      fileName: 'walkthrough.mp4',
      mimeType: 'video/mp4',
      byteSize: 4,
    });

    render(<BriefDocument brief={briefWithDescription(video)} imageRoute={{ kind: 'shared' }} />);

    expect(screen.getByText('0:00 / 0:42')).toBeVisible();
    vi.restoreAllMocks();
  });

  it('names a video without playing it on a page published before video was public', () => {
    const video = serializeDocumentMedia({
      version: 1,
      kind: 'video',
      src: '/v1/orgs/org-1/document-media/media-1',
      fileName: 'walkthrough.mp4',
      mimeType: 'video/mp4',
      byteSize: 4,
    });

    const { container } = render(
      <BriefDocument
        brief={{ ...briefWithDescription(video), sharesMedia: false }}
        imageRoute={{ kind: 'shared' }}
      />,
    );

    expect(screen.getByText('walkthrough.mp4')).toBeVisible();
    expect(screen.getByText('Not shared on this page')).toBeVisible();
    expect(container.querySelector('video')).toBeNull();
  });

  it('includes the current host in a custom-domain public image route', () => {
    render(
      <BriefDocument
        brief={briefWithDescription(figure)}
        imageRoute={{ kind: 'domain', host: 'updates.example.com' }}
      />,
    );

    expect(screen.getByRole('img', { name: 'Route 109 bus' })).toHaveAttribute(
      'src',
      '/v1/public/briefs/domain/route-redesign/images/image-1?host=updates.example.com',
    );
  });

  it('preserves an existing remote HTTPS Markdown image', () => {
    render(
      <BriefDocument
        brief={briefWithDescription('![Remote diagram](https://images.example.com/diagram.png)')}
        imageRoute={{ kind: 'shared' }}
      />,
    );

    expect(screen.getByRole('img', { name: 'Remote diagram' })).toHaveAttribute(
      'src',
      'https://images.example.com/diagram.png',
    );
  });

  it('renders opted-in Resources with custom-domain host preservation and no internal app links', () => {
    const brief: PublicBriefOut = {
      ...briefWithDescription('See [Private task](https://example.com/docs) for background.'),
      resources: [
        {
          kind: 'attachment',
          id: 'att-pdf-1',
          title: 'Q4 Architecture Review',
          href: '/v1/public/briefs/domain/route-redesign/resources/att-pdf-1',
          format: 'PDF',
          byteSize: 2048,
        },
        {
          kind: 'attachment',
          id: 'att-link-1',
          title: 'Design Specification',
          href: 'https://docs.example.com/spec',
          format: 'docs.example.com',
          byteSize: null,
        },
      ],
    };

    const { container } = render(
      <BriefDocument brief={brief} imageRoute={{ kind: 'domain', host: 'updates.example.com' }} />,
    );

    expect(screen.getByRole('heading', { name: 'Resources', level: 2 })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Q4 Architecture Review' })).toHaveAttribute(
      'href',
      '/v1/public/briefs/domain/route-redesign/resources/att-pdf-1?host=updates.example.com',
    );
    expect(screen.getByText('PDF · 2.0 KB')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Design Specification' })).toHaveAttribute(
      'href',
      'https://docs.example.com/spec',
    );
    expect(container.querySelector('a[href^="/orgs/"]')).toBeNull();
  });
});
