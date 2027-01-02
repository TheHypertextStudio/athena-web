import '@testing-library/jest-dom/vitest';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { StepAthena } from '../../../src/components/onboarding/step-athena';

afterEach(cleanup);

describe('StepAthena', () => {
  it('introduces what Athena does above the autonomy options', () => {
    const onChange = vi.fn();
    render(<StepAthena value="ask_before_acting" onChange={onChange} />);

    expect(screen.getByLabelText('What Athena does')).toBeInTheDocument();
    expect(screen.getByText(/Drafts a realistic daily plan/)).toBeInTheDocument();
    expect(screen.getByText('How much should Athena do without asking?')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Act on routine work'));
    expect(onChange).toHaveBeenCalledWith('routine_autonomy');
  });
});
