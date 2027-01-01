import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { mention, register } = vi.hoisted(() => ({
  mention: vi.fn<() => { card: unknown; pending: boolean }>(),
  register: vi.fn(),
}));
vi.mock('../../../src/components/mentions/mention-hydration', () => ({
  useMentionCard: mention,
  useRegisterMention: () => register,
}));

import { resolveApprovedEmbed } from '../../../src/components/library/viewers/embed-registry';
import { LinkEmbed } from '../../../src/components/media/link-embed';

const url = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
const embed = resolveApprovedEmbed(url);
if (!embed) throw new Error('Expected an approved embed.');

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('a link that stands alone', () => {
  it('is named after the page once the server has looked it up', () => {
    mention.mockReturnValue({
      card: { kind: 'external', url, resource: { title: 'Big Buck Bunny' } },
      pending: false,
    });
    render(<LinkEmbed embed={embed} label={url} />);

    expect(screen.getByText('Big Buck Bunny')).toBeVisible();
    expect(screen.queryByText(url)).not.toBeInTheDocument();
    expect(register).toHaveBeenCalledWith({ kind: 'external', url });
    expect(screen.getByRole('button', { name: 'Load preview from YouTube' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open externally' })).toHaveAttribute('href', url);
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('keeps the words the author gave it, and never shows the bare address', () => {
    mention.mockReturnValue({ card: undefined, pending: true });
    const { rerender } = render(<LinkEmbed embed={embed} label="Our trailer" />);
    expect(screen.getByText('Our trailer')).toBeVisible();

    rerender(<LinkEmbed embed={embed} label={url} />);
    expect(screen.getByText('YouTube video')).toBeVisible();
    expect(screen.queryByText(url)).not.toBeInTheDocument();
  });
});
