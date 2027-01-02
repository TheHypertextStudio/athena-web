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
  it('shows the page itself with nothing to press, and tells YouTube only which site asks', () => {
    mention.mockReturnValue({ card: undefined, pending: true });
    render(<LinkEmbed embed={embed} label={url} />);

    const frame = screen.getByTitle('YouTube video');
    expect(frame).toHaveAttribute('src', embed.embedUrl);
    expect(frame).toHaveAttribute('loading', 'lazy');
    expect(frame).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    expect(screen.queryByText(url)).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('is named after the page once the server has looked it up', () => {
    mention.mockReturnValue({
      card: { kind: 'external', url, resource: { title: 'Big Buck Bunny' } },
      pending: false,
    });
    render(<LinkEmbed embed={embed} label={url} />);

    expect(screen.getByTitle('Big Buck Bunny')).toBeInTheDocument();
    expect(register).toHaveBeenCalledWith({ kind: 'external', url });
  });

  it('keeps the words the author gave it', () => {
    mention.mockReturnValue({ card: undefined, pending: true });
    render(<LinkEmbed embed={embed} label="Our trailer" />);

    expect(screen.getByText('Our trailer')).toBeVisible();
    expect(screen.getByTitle('Our trailer')).toBeInTheDocument();
  });
});
