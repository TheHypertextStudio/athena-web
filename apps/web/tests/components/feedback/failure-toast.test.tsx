import '@testing-library/jest-dom/vitest';

import { Toaster, dismissAllNotices } from '@docket/ui/components';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { presentFailure } from '@/components/feedback/failure-toast';
import { ApiRequestError, ContractMismatchError } from '@/lib/query-core';
import { readProblemError } from '@/lib/problem';

afterEach(() => {
  dismissAllNotices();
  cleanup();
});

/** Present inside React's act so the toaster commits the notice. */
async function present(run: () => void): Promise<HTMLElement> {
  await act(async () => {
    run();
  });
  return screen.findByRole('alert');
}

describe('presentFailure', () => {
  it('tells the person their selected Lattice computer is unavailable', async () => {
    render(<Toaster />);
    const error = await readProblemError(
      new Response(
        JSON.stringify({
          type: 'about:blank',
          title: 'Selected Lattice computer unavailable',
          status: 503,
          code: 'lattice_unavailable',
        }),
        { status: 503, headers: { 'content-type': 'application/problem+json' } },
      ),
      'Athena could not answer right now.',
    );

    const alert = await present(() => presentFailure(error, 'Could not send your message.'));
    expect(alert).toHaveTextContent(/Lattice computer.*unavailable/i);
    expect(alert).toHaveTextContent(/wake the computer or reconnect/i);
  });

  it('never shows an exception message, only application-owned copy', async () => {
    render(<Toaster />);

    const alert = await present(() => {
      presentFailure(new Error('provider secret text'), 'Could not save the task.');
    });

    expect(alert).not.toHaveTextContent(/provider secret/);
    expect(alert).toHaveTextContent(/./);
  });

  it('offers Try again for a failure retrying can fix', async () => {
    const retry = vi.fn();
    render(<Toaster />);

    await present(() => {
      presentFailure(
        new ApiRequestError({ message: 'Could not save.', status: 500, code: 'internal' }),
        'Could not save.',
        { retry },
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('names the action that failed and gives no reason a catch-all code cannot supply', async () => {
    render(<Toaster />);

    const alert = await present(() => {
      presentFailure(
        new ApiRequestError({
          message: 'Could not save the cycle.',
          status: 409,
          code: 'conflict',
        }),
        'Could not save.',
      );
    });

    expect(alert).toHaveTextContent('Could not save the cycle.');
    expect(alert).not.toHaveTextContent(/conflict|state|return to docket/i);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('gives the reason for a refusal that has its own code', async () => {
    render(<Toaster />);

    const alert = await present(() => {
      presentFailure(
        new ApiRequestError({
          message: 'Could not save the cycle schedule.',
          status: 409,
          code: 'cycle_managed_by_provider',
        }),
        'Could not save.',
      );
    });

    expect(alert).toHaveTextContent('Could not save the cycle schedule.');
    expect(alert).toHaveTextContent(/connected app manages/i);
  });

  it('says nothing when what was asked for is already true', async () => {
    render(<Toaster />);

    await act(async () => {
      presentFailure(
        new ApiRequestError({ message: 'Could not link.', status: 409, code: 'already_done' }),
        'Could not link.',
      );
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers to reload when the page is older than the server', async () => {
    render(<Toaster />);

    const alert = await present(() => {
      presentFailure(new ContractMismatchError('Could not load.'), 'Could not load.');
    });

    expect(alert).toHaveTextContent('Reload Docket to continue.');
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('offers the destination that resolves a refusal retrying cannot', async () => {
    render(<Toaster />);

    const alert = await present(() => {
      presentFailure(
        new ApiRequestError({
          message: 'Could not save.',
          status: 402,
          code: 'product_required',
          organizationId: 'org_1',
        }),
        'Could not save.',
        { retry: vi.fn() },
      );
    });

    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(alert).toHaveTextContent(/Docket Pro/i);
    expect(screen.getByRole('link')).toHaveAttribute('href', '/orgs/org_1/settings/billing');
  });
});
