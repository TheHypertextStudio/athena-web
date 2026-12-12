import '@testing-library/jest-dom/vitest';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { writeClipboard } = vi.hoisted(() => ({
  writeClipboard: vi.fn(() => Promise.resolve(true)),
}));
vi.mock('../../../src/lib/clipboard/write', () => ({ writeClipboard }));

import {
  CopyableHandle,
  formatHandle,
  PersonHandle,
} from '../../../src/components/people/person-handle';
import { PersonRow } from '../../../src/components/people/person-row';

afterEach(() => {
  cleanup();
  writeClipboard.mockClear();
});

describe('usernames', () => {
  it('always shows a handle whole, with its @, and never translated', () => {
    expect(formatHandle('ada.example.com')).toBe('@ada.example.com');
    render(<PersonHandle handle="ada.example.com" />);
    const handle = screen.getByText('@ada.example.com');
    expect(handle).toHaveAttribute('translate', 'no');
    expect(handle).toHaveAttribute('title', '@ada.example.com');
  });

  it('renders nothing for a person without one', () => {
    const { container } = render(<PersonHandle handle={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('copies the handle as shown and acknowledges it', async () => {
    render(<CopyableHandle handle="ada.example.com" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy username @ada.example.com' }));
    expect(writeClipboard).toHaveBeenCalled();
    expect(JSON.stringify(writeClipboard.mock.calls[0])).toContain('@ada.example.com');
    expect(await screen.findByText('Username copied.')).toBeInTheDocument();
  });

  it('puts the username under the name in a People row', () => {
    render(
      <ul>
        <PersonRow
          href="/p"
          person={{
            actorId: 'a1',
            displayName: 'Ada Lovelace',
            status: 'active',
            roleName: null,
            handle: 'ada.example.com',
          }}
        />
      </ul>,
    );
    const name = screen.getByText('Ada Lovelace');
    const handle = screen.getByText('@ada.example.com');
    expect(name.compareDocumentPosition(handle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
