import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { resolveApprovedEmbed } from '@/components/library/viewers/embed-registry';
import { ThirdPartyEmbed } from '@/components/library/viewers/third-party-embed';
import { ViewerHostContext } from '@/components/library/viewers/viewer-host-context';

describe('resolveApprovedEmbed', () => {
  it('resolves allowlisted Figma, Google Workspace, Loom, and YouTube URLs', () => {
    expect(resolveApprovedEmbed('https://www.figma.com/design/Fig123/System')?.embedUrl).toContain(
      'https://www.figma.com/embed?embed_host=docket&url=',
    );
    expect(resolveApprovedEmbed('https://docs.google.com/document/d/doc_1/edit')?.embedUrl).toBe(
      'https://docs.google.com/document/d/doc_1/preview',
    );
    expect(
      resolveApprovedEmbed('https://docs.google.com/spreadsheets/d/sheet_1/edit')?.embedUrl,
    ).toBe('https://docs.google.com/spreadsheets/d/sheet_1/preview');
    expect(
      resolveApprovedEmbed('https://docs.google.com/presentation/d/deck_1/edit')?.embedUrl,
    ).toBe('https://docs.google.com/presentation/d/deck_1/preview');
    expect(
      resolveApprovedEmbed('https://www.loom.com/share/a1b2c3d4e5f60718293a4b5c')?.embedUrl,
    ).toBe('https://www.loom.com/embed/a1b2c3d4e5f60718293a4b5c');
    expect(resolveApprovedEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ')?.embedUrl).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    );
  });

  it('rejects arbitrary, insecure, and lookalike URLs', () => {
    expect(resolveApprovedEmbed('https://evil.example/embed/123')).toBeNull();
    expect(resolveApprovedEmbed('http://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(resolveApprovedEmbed('https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(resolveApprovedEmbed('javascript:alert(1)')).toBeNull();
  });
});

describe('ThirdPartyEmbed', () => {
  it('shows the sandboxed embed without a step in between', () => {
    const embed = resolveApprovedEmbed('https://www.loom.com/share/a1b2c3d4e5f60718293a4b5c');
    if (!embed) throw new Error('expected approved embed');

    render(<ThirdPartyEmbed embed={embed} title="Sprint demo walkthrough" />);
    const iframe = screen.getByTitle('Sprint demo walkthrough');
    expect(iframe.tagName).toBe('IFRAME');
    expect(iframe).toHaveAttribute('src', embed.embedUrl);
    expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
    expect(iframe).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(iframe).toHaveAttribute('loading', 'lazy');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute('href', embed.externalUrl);
  });

  it('tells YouTube which site embeds it, because it refuses to play otherwise', () => {
    const embed = resolveApprovedEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    if (!embed) throw new Error('expected approved embed');

    render(<ThirdPartyEmbed embed={embed} title="Launch talk" />);
    expect(screen.getByTitle('Launch talk')).toHaveAttribute('referrerpolicy', 'strict-origin');
  });

  it('leaves the name and the Open link to the page that hosts it', () => {
    const embed = resolveApprovedEmbed('https://www.loom.com/share/a1b2c3d4e5f60718293a4b5c');
    if (!embed) throw new Error('expected approved embed');

    const slot = document.createElement('div');
    document.body.append(slot);
    try {
      render(
        <ViewerHostContext.Provider value={{ bleed: true, toolbarSlot: slot, actionsSlot: null }}>
          <ThirdPartyEmbed embed={embed} title="Sprint demo bleed" />
        </ViewerHostContext.Provider>,
      );
      expect(screen.getByTitle('Sprint demo bleed')).toBeInTheDocument();
      expect(screen.queryByRole('link')).toBeNull();
      expect(slot).toBeEmptyDOMElement();
    } finally {
      slot.remove();
    }
  });
});
