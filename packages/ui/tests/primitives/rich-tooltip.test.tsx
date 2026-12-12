import '@testing-library/jest-dom/vitest';

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RichTooltip } from '../../src/primitives/rich-tooltip';

/** Props for {@link Explained}. */
interface ExplainedProps {
  readonly href?: string;
}

function Explained({ href = '/docs/atproto' }: ExplainedProps): React.JSX.Element {
  return (
    <RichTooltip
      label="About ATProto accounts"
      subhead="One account across apps"
      action={{ label: 'Learn more', href }}
    >
      Your handle works in every app on the network.
    </RichTooltip>
  );
}

describe('RichTooltip', () => {
  it('is a named button that opens its explanation, subhead and link on click', async () => {
    render(<Explained />);
    expect(screen.queryByText(/every app on the network/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'About ATProto accounts' }));

    expect(await screen.findByText(/every app on the network/)).toBeInTheDocument();
    expect(screen.getByText('One account across apps')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Learn more' });
    expect(link).toHaveAttribute('href', '/docs/atproto');
    expect(link).not.toHaveAttribute('target');
  });

  it('opens external help in a new tab', async () => {
    render(<Explained href="https://clearthedocket.com/docs/x" />);
    fireEvent.click(screen.getByRole('button', { name: 'About ATProto accounts' }));
    const link = await screen.findByRole('link', { name: 'Learn more' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer');
  });

  it('closes on Escape', async () => {
    render(<Explained />);
    fireEvent.click(screen.getByRole('button', { name: 'About ATProto accounts' }));
    const body = await screen.findByText(/every app on the network/);
    fireEvent.keyDown(body, { key: 'Escape' });
    expect(screen.queryByText(/every app on the network/)).not.toBeInTheDocument();
  });

  it('renders without a subhead or action', async () => {
    render(<RichTooltip label="Why">Because.</RichTooltip>);
    fireEvent.click(screen.getByRole('button', { name: 'Why' }));
    expect(await screen.findByText('Because.')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});

describe('Field with a label accessory', () => {
  it('keeps the accessory out of the control’s accessible name', async () => {
    const { Field, Input } = await import('../../src/primitives/field');
    render(
      <Field
        label="Username"
        description="Like you.bsky.social"
        labelAccessory={<RichTooltip label="About usernames">Explained.</RichTooltip>}
      >
        <Input />
      </Field>,
    );
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'About usernames' })).toBeInTheDocument();
    expect(screen.getByText('Like you.bsky.social')).toBeInTheDocument();
  });

  it('shows an error in place of the description', async () => {
    const { Field, Input } = await import('../../src/primitives/field');
    render(
      <Field
        label="Username"
        description="Like you.bsky.social"
        error="Not found."
        labelAccessory={<span>i</span>}
      >
        <Input />
      </Field>,
    );
    expect(screen.getByText('Not found.')).toBeInTheDocument();
    expect(screen.queryByText('Like you.bsky.social')).not.toBeInTheDocument();
  });
});
