import { change, section, template } from './work-template-authoring-fixture';

import '@testing-library/jest-dom/vitest';

import { FUNDRAISING_CAMPAIGN_SCREEN, PRODUCT_LAUNCH_SCREEN } from '@docket/work/template-gallery';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { WorkTemplateForm } from '@/components/templates/work-template-authoring';
import { WorkTemplateDefinitionReview } from '@/components/templates/work-template-definition-review';

describe('WorkTemplateScreenField', () => {
  it('lets an initiative template choose product launch, fundraising campaign, custom, or standard', () => {
    const initial = template('initiative');
    render(<WorkTemplateForm orgId="org" initial={initial} onCreated={vi.fn()} />);
    section('Starting work');

    const overviewSelect = screen.getByLabelText('Overview screen');
    expect(overviewSelect).toHaveValue('none');

    fireEvent.change(overviewSelect, { target: { value: 'product-launch' } });
    expect(screen.getByText(/Leads with launch date and project readiness\./i)).toBeVisible();

    fireEvent.change(overviewSelect, { target: { value: 'fundraising-campaign' } });
    expect(
      screen.getByText(/Leads with end date, raised \(amount\) and project readiness\./i),
    ).toBeVisible();

    fireEvent.change(overviewSelect, { target: { value: 'custom' } });
    fireEvent.change(screen.getByLabelText('Date label'), { target: { value: 'Deadline' } });
    fireEvent.change(screen.getByLabelText('Goal measure'), { target: { value: 'number' } });
    fireEvent.change(screen.getByLabelText('Measure label'), { target: { value: 'Signups' } });
    expect(
      screen.getByText(/Leads with deadline, signups \(count\) and project readiness\./i),
    ).toBeVisible();

    section('Review');
    expect(
      screen.getByText('Overview screen: Deadline, Signups (count) and project readiness.'),
    ).toBeVisible();
  });

  it('hides the overview screen selector for non-initiative templates', () => {
    render(<WorkTemplateForm orgId="org" initial={template('project')} onCreated={vi.fn()} />);
    section('Starting work');
    expect(screen.queryByLabelText('Overview screen')).not.toBeInTheDocument();
  });

  it('clears the overview screen when changing a new template away from initiative', () => {
    render(<WorkTemplateForm orgId="org" initial={null} onCreated={vi.fn()} />);
    change('Template name', 'Campaign draft');
    change('Kind of work', 'initiative');
    section('Starting work');
    fireEvent.change(screen.getByLabelText('Overview screen'), {
      target: { value: 'fundraising-campaign' },
    });

    section('Purpose');
    change('Kind of work', 'project');
    section('Starting work');
    expect(screen.queryByLabelText('Overview screen')).not.toBeInTheDocument();

    section('Review');
    const starting = screen.getByRole('region', { name: 'Starting work' });
    expect(within(starting).queryByText(/Overview screen:/)).not.toBeInTheDocument();
  });

  it('displays preset screens in the template review view', () => {
    const launch = template('initiative');
    launch.definition.screen = PRODUCT_LAUNCH_SCREEN;
    const { rerender } = render(
      <WorkTemplateDefinitionReview
        orgId="org"
        form={{ definition: launch.definition, kind: 'initiative' }}
      />,
    );
    expect(screen.getByText('Overview screen: Launch date and project readiness.')).toBeVisible();

    const campaign = template('initiative');
    campaign.definition.screen = FUNDRAISING_CAMPAIGN_SCREEN;
    rerender(
      <WorkTemplateDefinitionReview
        orgId="org"
        form={{ definition: campaign.definition, kind: 'initiative' }}
      />,
    );
    expect(
      screen.getByText('Overview screen: End date, Raised (amount) and project readiness.'),
    ).toBeVisible();
  });
});
