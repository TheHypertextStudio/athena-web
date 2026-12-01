import '@testing-library/jest-dom/vitest';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { StepPlan } from '../../../src/components/onboarding/step-plan';

afterEach(cleanup);

describe('StepPlan', () => {
  it('renders Free and 14-day Docket Pro trial cards and notifies selection', () => {
    const onChange = vi.fn();
    render(<StepPlan value="pro_trial" onChange={onChange} />);

    expect(screen.getByText('Free')).toBeInTheDocument();
    expect(screen.getByText('14-day free trial')).toBeInTheDocument();
    expect(screen.getByText(/Athena — your built-in AI planning assistant/)).toBeInTheDocument();

    fireEvent.click(screen.getByText('Free'));
    expect(onChange).toHaveBeenCalledWith('free');
  });
});
