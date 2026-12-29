import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
  it('renders a click-to-load facade with no iframe until clicked, then isolates the iframe', async () => {
    const embed = resolveApprovedEmbed('https://www.loom.com/share/a1b2c3d4e5f60718293a4b5c');
    if (!embed) throw new Error('expected approved embed');

    render(<ThirdPartyEmbed embed={embed} title="Sprint demo walkthrough" />);
    expect(screen.queryByTitle('Sprint demo walkthrough')).toBeNull();
    expect(screen.getByText('Loads embedded content from Loom.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open externally/i })).toHaveAttribute(
      'href',
      embed.externalUrl,
    );

    await userEvent.click(screen.getByRole('button', { name: /Load preview/i }));
    const iframe = screen.getByTitle('Sprint demo walkthrough');
    expect(iframe.tagName).toBe('IFRAME');
    expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
    expect(iframe).toHaveAttribute('referrerpolicy', 'no-referrer');

    await userEvent.click(screen.getByRole('button', { name: /Unload preview/i }));
    expect(screen.queryByTitle('Sprint demo walkthrough')).toBeNull();
  });

  it('omits duplicate Open externally control in bleed mode once loaded', async () => {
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
      await userEvent.click(screen.getByRole('button', { name: /Load preview/i }));
      expect(screen.getByTitle('Sprint demo bleed')).toBeInTheDocument();
      expect(slot.querySelector('a')).toBeNull();
    } finally {
      slot.remove();
    }
  });
});
