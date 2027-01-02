import '@testing-library/jest-dom/vitest';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

import type * as UiComponents from '@docket/ui/components';
import type { PlanDraftOut, PlanNode, PlanRoster } from '@docket/work/plan-draft-contract';

vi.mock('@docket/ui/components', async (importOriginal) => ({
  ...(await importOriginal<typeof UiComponents>()),
  DatePicker: ({
    value,
    onChange,
    placeholder,
    ariaLabel,
  }: {
    value: string | null;
    onChange: (value: string | null) => void;
    placeholder: string;
    ariaLabel?: string;
  }) => (
    <button
      type="button"
      data-testid="date-picker"
      aria-label={ariaLabel}
      onClick={() => {
        onChange('2026-05-20');
      }}
    >
      {value ?? placeholder}
    </button>
  ),
  ActorPicker: ({
    value,
    onChange,
    options,
    placeholder,
  }: {
    value: string | null;
    onChange: (value: string | null) => void;
    options: readonly { value: string; label: string }[];
    placeholder: string;
  }) => (
    <button
      type="button"
      data-testid="actor-picker"
      data-options={options.map((option) => option.value).join(',')}
      onClick={() => {
        onChange('actor_2');
      }}
    >
      {value ?? placeholder}
    </button>
  ),
  EnumPicker: ({
    value,
    onChange,
    options,
    placeholder,
    ariaLabel,
  }: {
    value: string | null;
    onChange: (value: string | null) => void;
    options: readonly { value: string; label: string }[];
    placeholder: string;
    ariaLabel?: string;
  }) => (
    <button
      type="button"
      data-testid="enum-picker"
      aria-label={ariaLabel}
      data-count={options.length}
      onClick={() => {
        onChange(options[0]?.value ?? null);
      }}
    >
      {value ?? placeholder}
    </button>
  ),
}));

vi.mock('@/components/canvas/canvas-inspector', () => ({
  CanvasInspector: ({
    title,
    children,
    onClose,
    closeLabel,
    actions,
    footer,
  }: {
    title: string;
    children: ReactNode;
    onClose: () => void;
    closeLabel: string;
    actions?: ReactNode;
    footer?: ReactNode;
  }) => (
    <section aria-label={title}>
      {actions}
      {footer}
      <button type="button" aria-label={closeLabel} onClick={onClose} />
      {children}
    </section>
  ),
}));

vi.mock('@/components/docket-link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock('@/lib/query', () => ({
  useApiListQuery: () => ({
    data: { items: [{ id: 'tpl_1', name: 'Campaign', description: 'A drive' }] },
  }),
}));

vi.mock('@/components/templates/queries', () => ({
  templatesOfKindDef: () => ({}),
}));

import PlanInspector from '../../src/components/plan-canvas/plan-inspector';

function node(ref: string, overrides: Partial<PlanNode>): PlanNode {
  return {
    ref,
    kind: 'project',
    parentRef: 'init',
    initiativeRefs: [],
    initiativeIds: [],
    fields: { title: ref },
    templateId: null,
    status: 'draft',
    objectId: null,
    ...overrides,
  };
}

const PLAN: PlanDraftOut = {
  id: 'plan_1',
  organizationId: 'org_1' as PlanDraftOut['organizationId'],
  sessionId: null,
  rootInitiativeId: null,
  title: 'Spring',
  status: 'active',
  revision: 1,
  document: {
    nodes: [
      node('init', { kind: 'initiative', parentRef: null, fields: { title: 'Spring campaign' } }),
      node('p1', { fields: { title: 'Outreach', summary: 'Reach donors' } }),
      node('p2', {
        fields: { title: 'Done already' },
        status: 'confirmed',
        objectId: 'prj_2',
      }),
      node('t1', { kind: 'task', parentRef: 'p1', fields: { title: 'Segment' } }),
      node('s1', { kind: 'task', parentRef: 't1', fields: { title: 'Build the endpoint' } }),
    ],
    edges: [],
  },
  objects: {
    p2: {
      name: 'Done already',
      statusName: 'Planned',
      health: 'on_track',
      href: '/orgs/org_1/projects/prj_2',
      archived: false,
    },
  },
  createdAt: '2026-09-05T00:00:00.000Z',
  updatedAt: '2026-09-05T00:00:00.000Z',
};

const ROSTER: PlanRoster = {
  people: [
    { actorId: 'actor_1' as never, name: 'Priya', teamIds: ['team_product' as never] },
    { actorId: 'actor_2' as never, name: 'Sam', teamIds: ['team_eng' as never] },
  ],
  teams: [
    { id: 'team_eng' as never, name: 'Engineering' },
    { id: 'team_product' as never, name: 'Product' },
  ],
};

function renderInspector(
  nodeRef: string,
  overrides: Partial<Parameters<typeof PlanInspector>[0]> = {},
) {
  const onApply = vi.fn(() => Promise.resolve(null));
  const onConfirm = vi.fn();
  const onRemove = vi.fn();
  const onClose = vi.fn();
  const onAddSubtask = vi.fn();
  render(
    <PlanInspector
      plan={PLAN}
      nodeRef={nodeRef}
      orgId="org_1"
      canEdit
      committing={false}
      memberOptions={[{ value: 'actor_2', label: 'Sam' }]}
      roster={ROSTER}
      initiativeOptions={[{ value: 'ini_9', label: 'Brand refresh' }]}
      onApply={onApply}
      onAddSubtask={onAddSubtask}
      onConfirm={onConfirm}
      onRemove={onRemove}
      onClose={onClose}
      {...overrides}
    />,
  );
  return { onApply, onConfirm, onRemove, onClose, onAddSubtask };
}

afterEach(() => {
  cleanup();
});

describe('PlanInspector', () => {
  it('explains archived plans inside the inspector and keeps edits unavailable', () => {
    renderInspector('p1', { plan: { ...PLAN, status: 'archived' }, canEdit: false });
    expect(screen.getByRole('status')).toHaveTextContent(
      'This plan is archived. You can view the plan’s work here.',
    );
    expect(screen.getByLabelText('Title')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /^Confirm/ })).not.toBeInTheDocument();
  });

  it('lists what Docket changed on an imported draft and settles it with Looks right', () => {
    const checks = [
      { field: 'title' as const, note: 'The chatbot gave no title. Add one.' },
      { field: 'dueDate' as const, note: 'The chatbot’s due date, “soon”, isn’t a date.' },
    ];
    const plan: PlanDraftOut = {
      ...PLAN,
      document: {
        ...PLAN.document,
        nodes: PLAN.document.nodes.map((entry) =>
          entry.ref === 't1' ? { ...entry, checks } : entry,
        ),
      },
    };
    const { onApply } = renderInspector('t1', { plan });
    const group = screen.getByRole('status');
    expect(group).toHaveTextContent('Needs attention');
    expect(group).toHaveTextContent('The chatbot gave no title.');
    expect(group).toHaveTextContent('The chatbot’s due date, “soon”, isn’t a date.');
    fireEvent.click(screen.getByRole('button', { name: 'Looks right' }));
    expect(onApply).toHaveBeenCalledWith([{ op: 'clear_checks', ref: 't1' }]);
  });

  it('shows no checks on a draft without any, and no Looks right to a viewer who cannot edit', () => {
    renderInspector('t1');
    expect(screen.queryByText('Needs attention')).not.toBeInTheDocument();
    cleanup();
    const checks = [{ field: 'kind' as const, note: 'Task or project?' }];
    const plan: PlanDraftOut = {
      ...PLAN,
      document: {
        ...PLAN.document,
        nodes: PLAN.document.nodes.map((entry) =>
          entry.ref === 't1' ? { ...entry, checks } : entry,
        ),
      },
    };
    renderInspector('t1', { plan, canEdit: false });
    expect(screen.getByRole('status')).toHaveTextContent('Task or project?');
    expect(screen.queryByRole('button', { name: 'Looks right' })).not.toBeInTheDocument();
  });

  it('commits a retitled draft on blur as one set_fields op', () => {
    const { onApply } = renderInspector('p1');
    const title = screen.getByLabelText('Title');
    expect(title).toHaveValue('Outreach');
    fireEvent.change(title, { target: { value: 'Donor outreach' } });
    expect(onApply).not.toHaveBeenCalled();
    fireEvent.blur(title);
    expect(onApply).toHaveBeenCalledWith([
      { op: 'set_fields', ref: 'p1', fields: { title: 'Donor outreach' } },
    ]);
  });

  it('resets on Escape and refuses a blank title', () => {
    const { onApply } = renderInspector('p1');
    const title = screen.getByLabelText('Title');
    fireEvent.change(title, { target: { value: '' } });
    fireEvent.blur(title);
    expect(onApply).not.toHaveBeenCalled();
    fireEvent.change(title, { target: { value: 'Changed' } });
    fireEvent.keyDown(title, { key: 'Escape' });
    expect(title).toHaveValue('Outreach');
  });

  it('names what Confirm will create for a project with tasks', () => {
    const { onConfirm } = renderInspector('p1');
    const confirm = screen.getByRole('button', { name: /confirm/i });
    expect(confirm.title).toMatch(/initiative/);
    expect(confirm.title).toMatch(/project/);
    expect(confirm.title).toMatch(/task/);
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith(['p1']);
  });

  it('sets the target date through the shared date picker as one set_fields op', () => {
    const { onApply } = renderInspector('p1');
    fireEvent.click(screen.getByRole('button', { name: 'Target date' }));
    expect(onApply).toHaveBeenCalledWith([
      { op: 'set_fields', ref: 'p1', fields: { targetDate: '2026-05-20' } },
    ]);
  });

  it('sets the lead through the actor picker and joins an initiative through the enum picker', () => {
    const { onApply } = renderInspector('p1');
    fireEvent.click(screen.getByTestId('actor-picker'));
    expect(onApply).toHaveBeenCalledWith([
      { op: 'set_fields', ref: 'p1', fields: { leadId: 'actor_2' } },
    ]);
    const templatePicker = screen.getByRole('button', { name: 'Apply a template' });
    const initiativePicker = screen.getByRole('button', { name: 'Add an initiative' });
    fireEvent.click(templatePicker);
    expect(onApply).toHaveBeenCalledWith([
      { op: 'apply_template', ref: 'p1', templateId: 'tpl_1' },
    ]);
    fireEvent.click(initiativePicker);
    expect(onApply).toHaveBeenLastCalledWith([
      expect.objectContaining({
        op: 'upsert_node',
        node: expect.objectContaining({ ref: 'p1', initiativeIds: ['ini_9'] }),
      }),
    ]);
  });

  it('shows a created node read-only with a link to its record', () => {
    const { onRemove } = renderInspector('p2');
    expect(screen.queryByLabelText('Title')).toBeNull();
    expect(screen.getByRole('link')).toHaveAttribute('href', '/orgs/org_1/projects/prj_2');
    expect(screen.queryByRole('button', { name: /remove/i })).toBeNull();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('hides every write when the viewer cannot edit', () => {
    renderInspector('p1', { canEdit: false });
    expect(screen.getByLabelText('Title')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /confirm/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /remove/i })).toBeNull();
  });

  it('closes from its header and keeps Remove in the overflow, away from Confirm', async () => {
    const { onClose, onRemove } = renderInspector('t1');
    expect(screen.queryByRole('button', { name: /remove/i })).toBeNull();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /remove from plan/i }));
    expect(onRemove).toHaveBeenCalledWith('t1');
    fireEvent.click(screen.getByRole('button', { name: /close task details/i }));
    expect(onClose).toHaveBeenCalled();
  });

  it('assigns a task from the roster, storing the team and person ids', () => {
    const { onApply } = renderInspector('t1');
    const [teamPicker] = screen.getAllByTestId('enum-picker');
    if (!teamPicker) throw new Error('Expected a team picker.');
    fireEvent.click(teamPicker);
    expect(onApply).toHaveBeenCalledWith([
      { op: 'set_fields', ref: 't1', fields: { teamId: 'team_eng' } },
    ]);
    const people = screen.getByTestId('actor-picker');
    expect(people.dataset['options']).toBe('actor_1,actor_2');
    fireEvent.click(people);
    expect(onApply).toHaveBeenLastCalledWith([
      { op: 'set_fields', ref: 't1', fields: { assigneeId: 'actor_2' } },
    ]);
  });

  it('lists only the chosen team’s people once a task has a team', () => {
    const withTeam: PlanDraftOut = {
      ...PLAN,
      document: {
        ...PLAN.document,
        nodes: PLAN.document.nodes.map((n) =>
          n.ref === 't1' ? { ...n, fields: { ...n.fields, teamId: 'team_eng' as never } } : n,
        ),
      },
    };
    renderInspector('t1', { plan: withTeam });
    expect(screen.getByTestId('actor-picker').dataset['options']).toBe('actor_2');
  });

  it('adds a subtask under a task and offers none under a subtask', async () => {
    const { onAddSubtask } = renderInspector('t1');
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /add subtask/i }));
    expect(onAddSubtask).toHaveBeenCalledWith('t1');
    cleanup();
    const again = renderInspector('s1');
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More actions' }));
    const item = await screen.findByRole('menuitem', { name: /add subtask/i });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(item);
    expect(again.onAddSubtask).not.toHaveBeenCalled();
  });

  it('confirms from one small footer control that names what it creates', () => {
    const { onConfirm } = renderInspector('p1');
    const confirm = screen.getByRole('button', { name: /^Confirm$/ });
    expect(confirm.title).toMatch(/project/);
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith(['p1']);
    expect(screen.queryByRole('button', { name: /ask athena/i })).toBeNull();
  });
});
