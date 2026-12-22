import '@testing-library/jest-dom/vitest';

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { makeQueryWrapper, okResponse } from '../support/query';

const patch = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/api', () => ({
  api: { v1: { me: { athena: { lattice: { $patch: patch } } } } },
}));
vi.mock('../../src/components/authentication-interlock', () => ({
  useAuthenticationRecovery: () => (action: () => Promise<unknown>) => action(),
  useOptionalAuthenticationRecovery: () => (action: () => Promise<unknown>) => action(),
}));

import { LatticeReadyWork } from '../../src/app/(app)/settings/athena/lattice-ready-work';

afterEach(cleanup);

describe('Start tasks agents can pick up', () => {
  it('stops the computer from starting tasks nobody labeled for it', async () => {
    patch.mockResolvedValue(okResponse({}));
    render(<LatticeReadyWork enabled readyWork />, { wrapper: makeQueryWrapper().wrapper });

    const choice = screen.getByRole('switch', { name: 'Start tasks agents can pick up' });
    expect(choice).toBeChecked();
    fireEvent.click(choice);

    await waitFor(() => {
      expect(patch).toHaveBeenCalledWith({ json: { readyWork: false } });
    });
  });

  it('is left out while Athena does not run on the computer', () => {
    render(<LatticeReadyWork enabled={false} readyWork />, {
      wrapper: makeQueryWrapper().wrapper,
    });
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });
});
